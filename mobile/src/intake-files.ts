import { Platform } from 'react-native';

/**
 * Files the beneficiary added to a request, kept on this phone so they can pick them again ("existing uploads") and
 * so a returned request can be resent: the office API needs every file again on each resubmission and offers no way
 * to download them back. Drafts keep typed details when the person leaves a form. Selfies are never kept here.
 */
export type SavedFile = { id: string; name: string; mimeType: string; size: number; uri: string; savedAt: string };
type Index = { files: SavedFile[]; sent: Record<string, Record<string, string>>; drafts: Record<string, unknown> };

const empty = (): Index => ({ files: [], sent: {}, drafts: {} });
let memory: Index = empty();
const native = Platform.OS !== 'web';

async function storage() {
  const { Directory, File, Paths } = await import('expo-file-system');
  const folder = new Directory(Paths.document, 'garantiyaid-files');
  if (!folder.exists) folder.create({ intermediates: true });
  return { File, folder, index: new File(folder, 'index.json') };
}

async function read(): Promise<Index> {
  if (!native) return memory;
  try {
    const { index } = await storage();
    if (!index.exists) return empty();
    return { ...empty(), ...JSON.parse(index.textSync()) };
  } catch {
    return memory;
  }
}

async function write(next: Index) {
  memory = next;
  if (!native) return;
  try {
    const { index } = await storage();
    if (!index.exists) index.create();
    index.write(JSON.stringify(next));
  } catch { /* Keep the in-memory copy for this session. */ }
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function listSavedFiles() {
  const index = await read();
  if (!native) return index.files;
  try {
    const { File } = await import('expo-file-system');
    return index.files.filter((file) => new File(file.uri).exists);
  } catch {
    return index.files;
  }
}

/** Copies a picked or photographed file into this app's storage and lists it as an existing upload. */
export async function saveFile(source: { uri: string; name: string; mimeType: string; size?: number | null }) {
  const id = newId();
  const extension = /\.([a-z0-9]+)$/i.exec(source.name)?.[1]?.toLowerCase() ?? (source.mimeType === 'application/pdf' ? 'pdf' : source.mimeType === 'image/png' ? 'png' : 'jpg');
  let uri = source.uri;
  let size = source.size ?? 0;
  if (native) {
    const { File, folder } = await storage();
    const target = new File(folder, `${id}.${extension}`);
    await new File(source.uri).copy(target);
    uri = target.uri;
    size = target.size ?? size;
  }
  const saved: SavedFile = { id, name: source.name, mimeType: source.mimeType, size, uri, savedAt: new Date().toISOString() };
  const index = await read();
  await write({ ...index, files: [saved, ...index.files] });
  return saved;
}

export async function removeSavedFile(id: string) {
  const index = await read();
  const file = index.files.find((item) => item.id === id);
  if (file && native) {
    try { const { File } = await import('expo-file-system'); const stored = new File(file.uri); if (stored.exists) stored.delete(); } catch { /* Already gone. */ }
  }
  await write({ ...index, files: index.files.filter((item) => item.id !== id) });
}

/** Remembers which saved file was sent as each file of a request, so a correction can resend the same files. */
export async function rememberSentFiles(intakeId: string, pairs: { fileId: string; savedId: string }[]) {
  const index = await read();
  await write({ ...index, sent: { ...index.sent, [intakeId]: Object.fromEntries(pairs.map((pair) => [pair.fileId, pair.savedId])) } });
}

export async function sentFiles(intakeId: string) {
  const index = await read();
  const files = await listSavedFiles();
  const sent = index.sent[intakeId] ?? {};
  return Object.fromEntries(Object.entries(sent).map(([fileId, savedId]) => [fileId, files.find((file) => file.id === savedId) ?? null])) as Record<string, SavedFile | null>;
}

export async function loadDraft<T>(key: string): Promise<T | null> {
  return ((await read()).drafts[key] as T | undefined) ?? null;
}
export async function saveDraft(key: string, value: unknown) {
  const index = await read();
  await write({ ...index, drafts: { ...index.drafts, [key]: value } });
}
export async function clearDraft(key: string) {
  const index = await read();
  const drafts = { ...index.drafts };
  delete drafts[key];
  await write({ ...index, drafts });
}
