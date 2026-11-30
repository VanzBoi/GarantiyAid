import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type Cropper = {
  cropImage(uri: string, left: number, top: number, width: number, height: number): Promise<string>;
  cropToFace(uri: string): Promise<string | null>;
};
type Size = { width: number; height: number };
export type Region = { left: number; top: number; width: number; height: number };

const cropper = () => Platform.OS === 'android' ? requireOptionalNativeModule<Cropper>('GarantiyAidFaceDetector') : null;

/**
 * Where an on-screen frame falls in the photo, as fractions of the upright photo. The camera preview fills the
 * screen and is cropped to it (cover), so the photo usually shows more than the screen did. `margin` widens the
 * region by that share of the frame on each side, so an edge that sat on the frame line is not cut off.
 */
export function frameInPhoto(photo: Size, screen: Size, frame: Region, margin = 0.04): Region {
  // A portrait screen shows an upright portrait photo, whichever way the camera stored its pixels.
  const portrait = screen.height >= screen.width;
  const width = portrait ? Math.min(photo.width, photo.height) : Math.max(photo.width, photo.height);
  const height = portrait ? Math.max(photo.width, photo.height) : Math.min(photo.width, photo.height);
  const scale = Math.max(screen.width / width, screen.height / height);
  const hiddenX = (width * scale - screen.width) / 2;
  const hiddenY = (height * scale - screen.height) / 2;
  const left = (frame.left - margin * frame.width + hiddenX) / scale / width;
  const top = (frame.top - margin * frame.height + hiddenY) / scale / height;
  const right = (frame.left + frame.width * (1 + margin) + hiddenX) / scale / width;
  const bottom = (frame.top + frame.height * (1 + margin) + hiddenY) / scale / height;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return { left: clamp(left), top: clamp(top), width: clamp(right) - clamp(left), height: clamp(bottom) - clamp(top) };
}

/** Keeps only the framed part of a photo. Without the on-device module, the whole photo is kept. */
export async function cropToRegion(uri: string, region: Region) {
  const native = cropper();
  if (!native?.cropImage) return uri;
  try { return await native.cropImage(uri, region.left, region.top, region.width, region.height); } catch { return uri; }
}

/**
 * Keeps the head and shoulders of the face in a selfie. Resolves null when the photo shows no face, so the person can
 * retake it; without the on-device module, the whole photo is kept.
 */
export async function cropSelfie(uri: string): Promise<string | null> {
  const native = cropper();
  if (!native?.cropToFace) return uri;
  try { return await native.cropToFace(uri); } catch { return uri; }
}
