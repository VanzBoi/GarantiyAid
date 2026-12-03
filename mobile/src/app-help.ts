// Answers about using this app, in English, Cebuano (Bisaya) or Tagalog, chosen from the words of the question. They
// describe the app's own screens and the office's steps only; they never state a person's status, amounts or dates,
// which come from the saved records. A question this help does not recognize goes to the office assistant as before.

export type HelpLanguage = 'en' | 'bs' | 'tl';
type Answer = Record<HelpLanguage, string>;
type Topic = { id: string; words: string[]; answer: Answer };

// Lower case, no accents, and hyphens as spaces ("pag-reset" reads as "pag reset"), padded so whole words match.
const normalize = (text: string) => ` ${text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
const words = (text: string) => normalize(text).trim().split(' ').filter(Boolean);

// Words only one of the two languages uses (shared words such as "ako", "ko" or "ba" tell nothing).
const TAGALOG = ['paano', 'ano', 'saan', 'kailan', 'bakit', 'hindi', 'nakalimutan', 'kailangan', 'ng', 'po', 'ito', 'yung', 'aking', 'magpalit', 'nasaan', 'paki', 'ka ba', 'ba ako', 'ang aking', 'gamitin', 'kumuha', 'ko ang', 'ko na'];
const ENGLISH = ['how', 'what', 'where', 'when', 'why', 'my', 'the', 'do', 'can', 'is', 'does', 'i', 'to', 'for'];
const BISAYA = ['unsaon', 'unsa', 'asa', 'kanus a', 'kanusa', 'ngano', 'nganong', 'dili', 'nakalimtan', 'kinahanglan', 'nako', 'akong', 'ug', 'naa', 'man', 'diay', 'kini', 'ilisan', 'usbon', 'giunsa', 'ayaw', 'sunod', 'karon'];
/** The language of a question, from its common words; the app's language when the words do not tell. */
export function questionLanguage(text: string, fallback: HelpLanguage = 'en'): HelpLanguage {
  const padded = normalize(text);
  const count = (list: string[]) => list.filter((word) => padded.includes(normalize(word))).length;
  const tl = count(TAGALOG), bs = count(BISAYA);
  if (!tl && !bs) return count(ENGLISH) ? 'en' : fallback;
  return tl > bs ? 'tl' : bs > tl ? 'bs' : fallback === 'en' ? 'bs' : fallback;
}

const TOPICS: Topic[] = [
  { id: 'reset-password', words: ['forgot password', 'reset password', 'reset my password', 'forgot my password', 'nakalimtan password', 'nakalimtan akong password', 'nakalimot password', 'nakalimutan password', 'nakalimutan ko password', 'i-reset password', 'reset sa password', 'reset ang password', 'bag-ong password', 'bagong password'],
    answer: {
      en: 'To reset your password: on the Log in screen tap "Forgot password?", enter your mobile number, type the 6-digit SMS code, then set a new password. If no code arrives, wait one minute and request a new one.',
      bs: 'Aron ma-reset ang password: sa Log in screen, i-tap ang "Nakalimot sa password?", isulod ang imong mobile number, i-type ang 6 ka numero nga SMS code, dayon paghimo og bag-ong password. Kung walay code nga moabot, paghulat og usa ka minuto ug pangayo og bag-o.',
      tl: 'Para i-reset ang password: sa Log in screen, i-tap ang "Forgot password?", ilagay ang iyong mobile number, i-type ang 6-digit na SMS code, at gumawa ng bagong password. Kung walang dumating na code, maghintay ng isang minuto at humingi ng bago.' } },
  { id: 'change-password', words: ['change password', 'change my password', 'new password', 'usbon password', 'usab password', 'usba ang password', 'ilisan password', 'ilisan akong password', 'usba password', 'palitan password', 'magpalit ng password', 'palitan ang password'],
    answer: {
      en: 'To change your password while logged in: open Profile, tap "Change password", enter your current password, then the new one twice.',
      bs: 'Aron usbon ang password samtang naka-log in: ablihi ang Profile, i-tap ang "Usba ang password", isulod ang karon nga password, dayon ang bag-o kaduha.',
      tl: 'Para palitan ang password habang naka-log in: buksan ang Profile, i-tap ang "Change password", ilagay ang kasalukuyang password, at ang bago nang dalawang beses.' } },
  { id: 'login', words: ['log in', 'login', 'sign in', 'cannot log in', 'cant log in', 'dili ko maka log in', 'dili maka login', 'maka-log in', 'hindi makapag-login', 'hindi maka login', 'code not received', 'walay code', 'wala ang code', 'walang code', 'otp', 'sms code'],
    answer: {
      en: 'Log in with your mobile number and password. If you forgot the password, use "Forgot password?" on the Log in screen to set a new one with an SMS code. If your number already has an account, do not register again; your saved record returns when you log in, also after reinstalling the app.',
      bs: 'Log in gamit ang imong mobile number ug password. Kung nakalimtan ang password, gamita ang "Nakalimot sa password?" sa Log in screen aron maghimo og bag-o gamit ang SMS code. Kung naa nay account ang imong numero, ayaw na pag-register pag-usab; mobalik ang imong natipig nga rekord inig log in, bisan human i-install pag-usab ang app.',
      tl: 'Mag-log in gamit ang iyong mobile number at password. Kung nakalimutan ang password, gamitin ang "Forgot password?" sa Log in screen para gumawa ng bago gamit ang SMS code. Kung may account na ang iyong numero, huwag nang mag-register ulit; babalik ang iyong naka-save na record pag nag-log in ka, kahit i-install mo ulit ang app.' } },
  { id: 'logged-out', words: ['logged out', 'log out by itself', 'nag log out', 'na log out', 'na-logout', 'automatic logout', 'auto logout', 'kusa nag logout', 'kusang nag-logout', 'inactivity'],
    answer: {
      en: 'For your security, the app asks "Are you still using the app?" after 1 minute without activity and logs out after 2 minutes. Tap Continue to stay. While your QR claim pass is open or a photo is uploading, it does not log out. Just log in again to continue.',
      bs: 'Para sa imong seguridad, mangutana ang app og "Gigamit pa ba nimo ang app?" human sa 1 ka minuto nga walay paggamit, ug mo-log out human sa 2 ka minuto. I-tap ang Padayon aron magpabilin. Samtang bukas ang imong QR claim pass o nag-upload ang litrato, dili kini mo-log out. Log in lang pag-usab aron mopadayon.',
      tl: 'Para sa iyong seguridad, magtatanong ang app ng "Ginagamit mo pa ba ang app?" pagkatapos ng 1 minutong walang galaw, at magla-log out pagkatapos ng 2 minuto. I-tap ang Continue para manatili. Habang bukas ang QR claim pass o nag-a-upload ng litrato, hindi ito magla-log out. Mag-log in lang ulit.' } },
  { id: 'register', words: ['register', 'create account', 'sign up', 'magparehistro', 'mag register', 'pagrehistro', 'magrehistro', 'paghimo og account', 'gumawa ng account', 'new account'],
    answer: {
      en: 'Tap "Create Account", enter your details and barangay, verify your number with the SMS code, set a password, then send your photo ID and a live selfie. Your barangay office checks the request and links it to your beneficiary record; you get a notice when they decide.',
      bs: 'I-tap ang "Create Account", isulod ang imong detalye ug barangay, i-verify ang numero gamit ang SMS code, paghimo og password, dayon ipadala ang photo ID ug live selfie. Susihon sa barangay office ang request ug i-link kini sa imong beneficiary record; makadawat ka og pahibalo inig desisyon nila.',
      tl: 'I-tap ang "Create Account", ilagay ang iyong detalye at barangay, i-verify ang numero gamit ang SMS code, gumawa ng password, at ipadala ang photo ID at live selfie. Susuriin ng barangay office ang request at ili-link ito sa iyong beneficiary record; may abiso kapag nagpasya sila.' } },
  { id: 'identity', words: ['verify identity', 'verify my identity', 'identity verification', 'not verified', 'i-verify identity', 'i-verify akong identity', 'beripikahin', 'identity', 'photo id and selfie', 'admin approval', 'wala pa ma-verify', 'hindi pa verified'],
    answer: {
      en: 'Identity verification unlocks your QR claim pass. Open Profile > Identity verification: choose your photo ID, agree to the consent, then take a live selfie. The status becomes "ID and selfie sent · Waiting for Admin approval"; the Admin then approves it on the office system. This is separate from Face setup for pickup.',
      bs: 'Ang identity verification maoy moabli sa imong QR claim pass. Ablihi ang Profile > Identity verification: pilia ang photo ID, mouyon sa consent, dayon pagkuha og live selfie. Mahimong "Napadala ang ID ug selfie · Naghulat sa pag-aprobar sa Admin" ang status; dayon aprobahan kini sa Admin sa office system. Lahi kini sa Face setup para sa pickup.',
      tl: 'Ang identity verification ang magbubukas ng iyong QR claim pass. Buksan ang Profile > Identity verification: piliin ang photo ID, sumang-ayon sa consent, at kumuha ng live selfie. Magiging "ID and selfie sent · Waiting for Admin approval" ang status; aaprubahan ito ng Admin sa office system. Hiwalay ito sa Face setup for pickup.' } },
  { id: 'selfie', words: ['face scan', 'selfie', 'face failed', 'face scan failed', 'napakyas face', 'napakyas akong face scan', 'face did not match', 'liveness', 'dili mo capture', 'ayaw mo capture', 'hindi ma-capture', 'camera'],
    answer: {
      en: 'For a good selfie: stand in a well-lit place, face the camera directly, remove glasses, cap or mask, keep only your face in the frame, and hold still before tapping the button. A photo of a photo or a screen is refused. The check can take up to a few minutes; keep the app open. If it says the face did not match your ID, retake it in better light or ask your barangay facilitator.',
      bs: 'Para sa maayong selfie: barog sa hayag nga lugar, atubangi diretso ang camera, tanggala ang antipara, kalo o mask, imong nawong ra ang naa sa frame, ug ayaw paglihok sa dili pa i-tap ang button. Dili dawaton ang litrato sa litrato o screen. Ang pagsusi mahimong molungtad og pipila ka minuto; ayaw sirad-i ang app. Kung moingon nga wala motugma sa ID, kuhai pag-usab sa mas hayag nga lugar o pangutana sa barangay facilitator.',
      tl: 'Para sa magandang selfie: tumayo sa maliwanag na lugar, humarap nang diretso sa camera, tanggalin ang salamin, sumbrero o mask, mukha mo lang ang nasa frame, at huwag gumalaw bago i-tap ang button. Hindi tinatanggap ang litrato ng litrato o screen. Maaaring tumagal ng ilang minuto ang pagsusuri; huwag isara ang app. Kung hindi tumugma sa ID, kumuha ulit sa mas maliwanag na lugar o magtanong sa barangay facilitator.' } },
  { id: 'face-setup', words: ['face setup', 'face setup for pickup', 'register my face', 'face profile', 'face enrollment', 'irehistro akong nawong', 'irehistro ang nawong', 'i-enroll ang mukha', 'face for pickup'],
    answer: {
      en: 'Face setup for pickup saves the face that staff match at pickups that check your face. After the Admin approves your identity, open Profile > Face setup for pickup and take a live selfie; or your barangay facilitator can capture it in person. When it shows "Face setup complete", there is nothing more to do.',
      bs: 'Ang Face setup para sa pickup nagtipig sa nawong nga itugma sa staff sa mga pickup nga mosusi sa nawong. Human aprobahan sa Admin ang imong identity, ablihi ang Profile > Face setup para sa pickup ug pagkuha og live selfie; o ang barangay facilitator ang mokuha sa personal. Kung "Kompleto na ang face setup" na, wala nay buhaton.',
      tl: 'Ang Face setup for pickup ang nagse-save ng mukhang itutugma ng staff sa mga pickup na sumusuri ng mukha. Pagkatapos aprubahan ng Admin ang iyong identity, buksan ang Profile > Face setup for pickup at kumuha ng live selfie; o ang barangay facilitator ang kukuha nang personal. Kapag "Face setup complete" na, wala nang gagawin.' } },
  { id: 'qr', words: ['qr', 'claim pass', 'claim qr', 'show qr', 'qr code', 'qr pass'],
    answer: {
      en: 'Your QR claim pass opens after your account is linked, your identity is approved, and a pickup is scheduled for you. Open My Assistance and tap "Show Claim QR" on the pickup, then show it to staff at the venue. Each pickup has its own QR, and a used QR cannot be scanned again.',
      bs: 'Maablihan ang imong QR claim pass human ma-link ang account, maaprobahan ang identity, ug naay pickup nga naka-iskedyul para nimo. Ablihi ang Akong Ayuda ug i-tap ang "Show Claim QR" sa pickup, dayon ipakita sa staff sa lugar. Matag pickup naay kaugalingong QR, ug ang nagamit na nga QR dili na ma-scan pag-usab.',
      tl: 'Mabubuksan ang QR claim pass kapag naka-link na ang account, aprubado ang identity, at may naka-schedule na pickup para sa iyo. Buksan ang My Assistance at i-tap ang "Show Claim QR" sa pickup, at ipakita ito sa staff sa venue. Bawat pickup ay may sariling QR, at hindi na maaaring i-scan ulit ang nagamit na.' } },
  { id: 'schedule', words: ['schedule', 'when is my', 'pickup date', 'claim date', 'iskedyul', 'kanus-a akong', 'kanusa akong', 'kailan ang', 'kailan ko', 'venue', 'asa ang pickup', 'saan ang pickup'],
    answer: {
      en: 'Your pickups are on Home and in My Assistance, with the date, time, venue and queue number. A pickup appears after DSWD approves your program and staff publish the event; you get a notice when it is published or changed.',
      bs: 'Ang imong mga pickup makita sa Home ug sa Akong Ayuda, uban ang petsa, oras, lugar ug numero sa pila. Mogawas ang pickup human aprobahan sa DSWD ang imong programa ug ipatik sa staff ang event; makadawat ka og pahibalo kung ipatik o usbon.',
      tl: 'Makikita ang iyong mga pickup sa Home at My Assistance, kasama ang petsa, oras, venue at numero sa pila. Lalabas ang pickup kapag inaprubahan ng DSWD ang iyong programa at nai-publish ng staff ang event; may abiso kapag nai-publish o binago.' } },
  { id: 'apply', words: ['apply', 'application', 'program', 'mag apply', 'pag-apply', 'mag-apply', 'requirements', 'kinahanglan dokumento', 'documents', 'dokumento', 'another program', 'laing programa', 'ibang programa'],
    answer: {
      en: 'Open the Programs tab. Under "Programs accepting applications", send each required document, then tap "Apply now". You can apply to more than one program. DSWD staff review each application, and its status shows under "My applications".',
      bs: 'Ablihi ang Programs tab. Sa "Mga programa nga nagdawat og aplikasyon", ipadala ang matag gikinahanglang dokumento, dayon i-tap ang "Pag-apply karon". Makaapply ka sa labaw sa usa ka programa. Susihon sa DSWD staff ang matag aplikasyon, ug makita ang status sa "Akong mga aplikasyon".',
      tl: 'Buksan ang Programs tab. Sa "Programs accepting applications", ipadala ang bawat kailangang dokumento, at i-tap ang "Apply now". Maaari kang mag-apply sa higit sa isang programa. Susuriin ng DSWD staff ang bawat aplikasyon, at makikita ang status sa "My applications".' } },
  { id: 'recovery', words: ['new number', 'lost sim', 'lost my phone', 'nawala akong sim', 'nawala ang sim', 'nawala ang phone', 'bag-ong numero', 'bagong numero', 'account recovery', 'recover account', 'change number', 'ilisan numero', 'palitan ang numero'],
    answer: {
      en: 'If you lost your SIM or changed numbers: register and verify the new number in the app, then send your photo ID and a live selfie with "Send recovery evidence". Bring the ID to your barangay office. A System Administrator moves your existing record to the new number; the old number then loses access.',
      bs: 'Kung nawala ang SIM o nag-ilis og numero: i-register ug i-verify ang bag-ong numero sa app, dayon ipadala ang photo ID ug live selfie pinaagi sa "Ipadala ang ebidensya sa pagbawi". Dad-a ang ID sa barangay office. Ibalhin sa System Administrator ang imong rekord sa bag-ong numero; dili na makaabli ang daan nga numero.',
      tl: 'Kung nawala ang SIM o nagpalit ng numero: i-register at i-verify ang bagong numero sa app, at ipadala ang photo ID at live selfie gamit ang "Send recovery evidence". Dalhin ang ID sa barangay office. Ililipat ng System Administrator ang iyong record sa bagong numero; mawawalan ng access ang lumang numero.' } },
  { id: 'notifications', words: ['notification', 'notifications', 'alerts', 'phone alerts', 'pahibalo', 'abiso'],
    answer: {
      en: 'Staff decisions appear in Notifications (the bell on Home). To get phone alerts, open Profile > Notification settings and turn on phone alerts, then allow notifications for GarantiyAid in Android settings.',
      bs: 'Ang mga desisyon sa staff makita sa Notifications (ang lingganay sa Home). Aron makadawat og alerto sa phone, ablihi ang Profile > Notification settings ug i-on ang phone alerts, dayon tugoti ang notifications sa GarantiyAid sa Android settings.',
      tl: 'Makikita ang mga desisyon ng staff sa Notifications (ang kampana sa Home). Para sa phone alerts, buksan ang Profile > Notification settings at i-on ang phone alerts, at payagan ang notifications ng GarantiyAid sa Android settings.' } },
  { id: 'staff', words: ['talk to staff', 'contact staff', 'human', 'tawag sa staff', 'makigsulti sa staff', 'kausapin ang staff', 'barangay office contact'],
    answer: {
      en: 'Tap "Talk to staff" at the top of this screen to send a request to your barangay office, or "Ask staff to reply" under an answer. Staff reply from the office system and their reply appears here.',
      bs: 'I-tap ang "Talk to staff" sa ibabaw niini nga screen aron magpadala og request sa barangay office, o "Ask staff to reply" ubos sa tubag. Motubag ang staff gikan sa office system ug makita dinhi ang ilang tubag.',
      tl: 'I-tap ang "Talk to staff" sa itaas ng screen na ito para magpadala ng request sa barangay office, o "Ask staff to reply" sa ilalim ng sagot. Sasagot ang staff mula sa office system at lalabas dito ang sagot nila.' } },
  { id: 'language', words: ['language', 'english', 'bisaya', 'cebuano', 'tagalog', 'pinulongan', 'wika'],
    answer: {
      en: 'Tap EN or BS at the top of any screen to switch the app between English and Bisaya. You can ask this assistant in English, Bisaya or Tagalog.',
      bs: 'I-tap ang EN o BS sa ibabaw sa bisan unsang screen aron ilisan ang pinulongan sa app tali sa English ug Bisaya. Mahimo kang mangutana niini nga assistant sa English, Bisaya o Tagalog.',
      tl: 'I-tap ang EN o BS sa itaas ng kahit anong screen para palitan ang wika ng app sa English o Bisaya. Maaari kang magtanong sa assistant na ito sa English, Bisaya o Tagalog.' } },
  { id: 'greeting', words: ['hello', 'hi', 'good morning', 'good afternoon', 'maayong buntag', 'maayong hapon', 'magandang umaga', 'magandang hapon', 'kumusta', 'thank you', 'salamat'],
    answer: {
      en: 'Hello! Ask me how to use the app: logging in, your password, verifying your identity, face setup, your QR claim pass, schedules, programs, or account recovery.',
      bs: 'Hello! Pangutana ko unsaon paggamit sa app: pag-log in, password, pag-verify sa identity, face setup, QR claim pass, iskedyul, programa, o pagbawi sa account.',
      tl: 'Hello! Tanungin mo ako kung paano gamitin ang app: pag-log in, password, pag-verify ng identity, face setup, QR claim pass, iskedyul, programa, o pag-recover ng account.' } },
];

/**
 * The best help topic for a question, with the answer in the question's language (or `fallback` when the words do
 * not tell), or null when no topic fits well enough.
 */
export function answerAppQuestion(question: string, fallback: HelpLanguage = 'en') {
  const asked = new Set(words(question));
  let best: { topic: Topic; score: number } | null = null;
  for (const topic of TOPICS) {
    // A phrase counts when all its words are in the question, in any order; longer phrases weigh more, so
    // "forgot password" beats "password", and "pag-reset sa akong password" still finds "reset password".
    const score = topic.words.reduce((sum, phrase) => {
      const needed = words(phrase);
      return sum + (needed.every((word) => asked.has(word)) ? needed.length : 0);
    }, 0);
    if (score > 0 && (!best || score > best.score)) best = { topic, score };
  }
  if (!best) return null;
  const language = questionLanguage(question, fallback);
  return { topic: best.topic.id, language, text: best.topic.answer[language] };
}
