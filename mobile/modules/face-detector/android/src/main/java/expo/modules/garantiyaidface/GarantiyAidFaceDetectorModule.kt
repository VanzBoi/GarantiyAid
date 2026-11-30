package expo.modules.garantiyaidface

import android.graphics.BitmapFactory
import android.graphics.Bitmap
import android.graphics.Matrix
import android.net.Uri
import android.speech.tts.TextToSpeech
import androidx.exifinterface.media.ExifInterface
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Locale
import kotlin.math.abs

class GarantiyAidFaceDetectorModule : Module() {
  private var speech: TextToSpeech? = null
  private var speechGeneration = 0
  private val detector by lazy {
    FaceDetection.getClient(FaceDetectorOptions.Builder()
      .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
      .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
      .setMinFaceSize(0.15f).build())
  }
  private val textRecognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
  // Finds the face to keep in a still selfie; accuracy matters more than speed for one photo.
  private val stillDetector by lazy {
    FaceDetection.getClient(FaceDetectorOptions.Builder()
      .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
      .setMinFaceSize(0.1f).build())
  }

  /** Saves a cropped photo as a new JPEG in the app cache and returns its file URI. */
  private fun saveCacheJpeg(bitmap: Bitmap, prefix: String): String {
    val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
    val file = File.createTempFile(prefix, ".jpg", context.cacheDir)
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
    return Uri.fromFile(file).toString()
  }

  /** Crops an upright bitmap to a region given as fractions of its width and height. */
  private fun cropFraction(bitmap: Bitmap, left: Double, top: Double, width: Double, height: Double): Bitmap {
    val x = (left.coerceIn(0.0, 1.0) * bitmap.width).toInt()
    val y = (top.coerceIn(0.0, 1.0) * bitmap.height).toInt()
    val w = (width.coerceIn(0.0, 1.0) * bitmap.width).toInt().coerceIn(1, bitmap.width - x)
    val h = (height.coerceIn(0.0, 1.0) * bitmap.height).toInt().coerceIn(1, bitmap.height - y)
    return Bitmap.createBitmap(bitmap, x, y, w, h)
  }

  /** Decodes an app-owned cache image (camera or picker copy) upright. Never reads remote or shared files. */
  private fun uprightCacheBitmap(uri: String, maxSide: Int = 0): Bitmap {
    val context = appContext.reactContext ?: throw IllegalStateException("Context unavailable")
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file") { "Expected a camera cache file" }
    val file = File(parsed.path ?: "").canonicalFile
    require(file.path.startsWith(context.cacheDir.canonicalPath + File.separator)) { "Not an app cache file" }
    val options = BitmapFactory.Options()
    if (maxSide > 0) {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.path, bounds)
      var sample = 1
      while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
      options.inSampleSize = sample
    }
    val original = BitmapFactory.decodeFile(file.path, options) ?: throw IllegalArgumentException("Invalid image")
    val exif = ExifInterface(file.path)
    val matrix = Matrix().apply {
      postRotate(exif.rotationDegrees.toFloat())
      if (exif.isFlipped) postScale(-1f, 1f)
    }
    val bitmap = Bitmap.createBitmap(original, 0, 0, original.width, original.height, matrix, true)
    if (bitmap !== original) original.recycle()
    return bitmap
  }

  override fun definition() = ModuleDefinition {
    Name("GarantiyAidFaceDetector")
    Function("speak") { text: String ->
      val context = appContext.reactContext ?: return@Function
      val generation = ++speechGeneration
      val say = {
        if (generation == speechGeneration) {
          speech?.language = Locale.US
          speech?.setSpeechRate(0.9f)
          speech?.speak(text.take(200), TextToSpeech.QUEUE_FLUSH, null, "face-guidance")
        }
      }
      if (speech == null) speech = TextToSpeech(context) { status -> if (status == TextToSpeech.SUCCESS) say() }
      else say()
    }
    Function("stopSpeaking") { speechGeneration++; speech?.stop(); Unit }
    AsyncFunction("recognizeText") { uri: String, promise: Promise ->
      val bitmap = uprightCacheBitmap(uri, 2400)
      textRecognizer.process(InputImage.fromBitmap(bitmap, 0))
        .addOnSuccessListener { result ->
          val lines = result.textBlocks.flatMap { block -> block.lines }.map { line ->
            val box = line.boundingBox
            mapOf(
              "text" to line.text,
              "x" to (box?.left ?: 0).toDouble() / bitmap.width,
              "y" to (box?.top ?: 0).toDouble() / bitmap.height,
              "height" to (box?.height() ?: 0).toDouble() / bitmap.height
            )
          }
          promise.resolve(mapOf("text" to result.text, "lines" to lines))
        }
        .addOnFailureListener { promise.reject("TEXT_RECOGNITION_FAILED", "Could not read the ID photo", it) }
        .addOnCompleteListener { bitmap.recycle() }
    }
    AsyncFunction("analyze") { uri: String, promise: Promise ->
      val bitmap = uprightCacheBitmap(uri)
      val sample = Bitmap.createScaledBitmap(bitmap, 160, 120, true)
      val pixels = IntArray(160 * 120)
      sample.getPixels(pixels, 0, 160, 0, 0, 160, 120)
      fun luma(index: Int): Double {
        val p = pixels[index]
        return ((p shr 16) and 255) * .299 + ((p shr 8) and 255) * .587 + (p and 255) * .114
      }
      var light = 0.0
      var edges = 0.0
      for (y in 1 until 119) for (x in 1 until 159) {
        val i = y * 160 + x
        val value = luma(i)
        light += value
        edges += abs(4 * value - luma(i - 1) - luma(i + 1) - luma(i - 160) - luma(i + 160))
      }
      if (sample !== bitmap) sample.recycle()
      detector.process(InputImage.fromBitmap(bitmap, 0))
        .addOnSuccessListener { faces ->
          val face = faces.firstOrNull()
          val bounds = face?.boundingBox
          promise.resolve(mapOf(
            "count" to faces.size,
            "x" to (bounds?.left ?: 0).toDouble() / bitmap.width,
            "y" to (bounds?.top ?: 0).toDouble() / bitmap.height,
            "width" to (bounds?.width() ?: 0).toDouble() / bitmap.width,
            "height" to (bounds?.height() ?: 0).toDouble() / bitmap.height,
            "yaw" to (face?.headEulerAngleY ?: 0f), "roll" to (face?.headEulerAngleZ ?: 0f),
            "leftEye" to (face?.leftEyeOpenProbability ?: -1f),
            "rightEye" to (face?.rightEyeOpenProbability ?: -1f),
            "brightness" to light / (118 * 158), "sharpness" to edges / (118 * 158)
          ))
        }
        .addOnFailureListener { promise.reject("FACE_ANALYSIS_FAILED", "Could not analyze camera image", it) }
        .addOnCompleteListener { bitmap.recycle() }
    }
    // Keeps only the part of a photo inside the on-screen frame (an ID card or a document), without the background.
    AsyncFunction("cropImage") { uri: String, left: Double, top: Double, width: Double, height: Double ->
      val bitmap = uprightCacheBitmap(uri)
      val cropped = cropFraction(bitmap, left, top, width, height)
      try { saveCacheJpeg(cropped, "crop-") } finally { if (cropped !== bitmap) cropped.recycle(); bitmap.recycle() }
    }
    // Keeps the head and shoulders of the largest face in a selfie. Resolves null when no face is found.
    AsyncFunction("cropToFace") { uri: String, promise: Promise ->
      val bitmap = uprightCacheBitmap(uri, 1600)
      stillDetector.process(InputImage.fromBitmap(bitmap, 0))
        .addOnSuccessListener { faces ->
          val face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
          if (face == null) { bitmap.recycle(); promise.resolve(null); return@addOnSuccessListener }
          val box = face.boundingBox
          val width = box.width() * 2.0
          val height = box.height() * 2.4
          val left = box.exactCenterX() - width / 2
          val top = box.exactCenterY() - height * 0.45
          val cropped = cropFraction(bitmap, left / bitmap.width, top / bitmap.height, width / bitmap.width, height / bitmap.height)
          try { promise.resolve(saveCacheJpeg(cropped, "selfie-")) }
          catch (error: Exception) { promise.reject("FACE_CROP_FAILED", "Could not save the selfie", error) }
          finally { if (cropped !== bitmap) cropped.recycle(); bitmap.recycle() }
        }
        .addOnFailureListener { bitmap.recycle(); promise.reject("FACE_ANALYSIS_FAILED", "Could not find a face in the selfie", it) }
    }
    OnDestroy { detector.close(); stillDetector.close(); textRecognizer.close(); speechGeneration++; speech?.stop(); speech?.shutdown() }
  }
}
