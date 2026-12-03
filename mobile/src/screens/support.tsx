import React, { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Badge, Button, Card, Chip, EmptyState, Notice, ScreenIntro, SectionHeader, styles, Txt, usePullRefresh } from '../components';
import { ApiRequestError, createSupportRequest, getSupportRequest, getSupportRequests, replySupportRequest,
  type SupportList, type SupportThread } from '../api';
import { useDemo } from '../state';
import { formatDateTime } from '../format';
import { colors as c } from '../theme';

// Retry identifiers only; server-side ownership checks authorize every request.
function retryId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, value => {
    const n = Math.floor(Math.random() * 16); return (value === 'x' ? n : (n & 3) | 8).toString(16);
  });
}
export function SupportContent() {
  const { accessToken, t } = useDemo();
  if (!accessToken) return <>
    <Notice persist>{t('Sign in to send a concern and view your saved staff replies.', 'Pag-sign in aron makapadala og kabalaka ug makita ang natipig nga tubag sa staff.')}</Notice>
    <Button onPress={() => router.replace('/flow/login')}>{t('Sign in', 'Pag-sign in')}</Button>
  </>;
  return <SupportWorkspace key={accessToken} />;
}
function SupportWorkspace() {
  const { accessToken, language, reset, t } = useDemo();
  const [list, setList] = useState<SupportList | null>(null);
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const mounted = useRef(true), pending = useRef(false), listRead = useRef(0), threadRead = useRef(0);
  const attempt = useRef<{ key: string; id: string; language: string } | null>(null);
  useEffect(() => { mounted.current = true; void loadList(); return () => { mounted.current = false; }; }, []);
  usePullRefresh(() => Promise.all([loadList(), selectedId ? loadThread(selectedId) : null]));
  async function failed(cause: unknown) {
    if (!mounted.current) return;
    if (cause instanceof ApiRequestError && cause.status === 401) { await reset(); return; }
    setError(cause instanceof ApiRequestError && cause.status === 409
      ? t('The request changed or its reply window ended. Refresh before trying again.', 'Nausab ang request o nahuman ang oras sa pagtubag. I-refresh sa dili pa mosulay pag-usab.')
      : t('Could not confirm the request. Your message is kept below; refresh your requests before retrying.', 'Wala makumpirma ang request. Gipabilin ang imong mensahe sa ubos; i-refresh ang mga request sa dili pa mosulay pag-usab.'));
  }
  async function loadList(page = 1) {
    if (pending.current) return;
    const read = ++listRead.current; setLoading(true); setError('');
    try { const next = await getSupportRequests(accessToken, page); if (mounted.current && read === listRead.current) setList(next); }
    catch (cause) { if (read === listRead.current) await failed(cause); }
    finally { if (mounted.current && read === listRead.current) setLoading(false); }
  }
  async function loadThread(id: string) {
    if (pending.current) return;
    const read = ++threadRead.current; setLoadingThread(true); setError('');
    try { const next = await getSupportRequest(accessToken, id); if (mounted.current && read === threadRead.current) setThread(next); }
    catch (cause) { if (read === threadRead.current) await failed(cause); }
    finally { if (mounted.current && read === threadRead.current) setLoadingThread(false); }
  }
  const open = (id: string) => { setSelectedId(id); setThread(null); setDraft(''); attempt.current = null; void loadThread(id); };
  async function send() {
    const messageText = draft.trim();
    if (!messageText || pending.current || (selectedId && (!thread?.request.canReply || loadingThread))) return;
    if (/<\/?[a-z][^>]*>/i.test(messageText)) { setError(t('Use plain text without HTML markup.', 'Gamita ang yano nga teksto nga walay HTML markup.')); return; }
    const key = JSON.stringify([selectedId, messageText]);
    if (attempt.current?.key !== key) attempt.current = { key, id: retryId(), language };
    const { id, language: requestLanguage } = attempt.current;
    pending.current = true; ++listRead.current; ++threadRead.current;
    setLoading(false); setLoadingThread(false); setSending(true); setError('');
    try {
      const saved = selectedId ? await replySupportRequest(accessToken, selectedId, { messageId: id, messageText })
        : await createSupportRequest(accessToken, { requestId: id, language: requestLanguage, messageText });
      if (!mounted.current) return;
      setThread(saved); setSelectedId(saved.request.id); setDraft(''); attempt.current = null;
      // The confirmed thread is enough to display success; refresh the list on returning.
    } catch (cause) { await failed(cause); }
    finally { pending.current = false; if (mounted.current) setSending(false); }
  }
  const status = (value: string) => value === 'resolved' ? t('Resolved', 'Nasulbad')
    : value === 'ended' ? t('Closed', 'Gisirad-an') : t('Open', 'Bukas');
  // The support API stores only message text, so a chosen concern type is written into the editable draft.
  const topics = [
    t('Claiming schedule', 'Iskedyul sa pag-claim'),
    t('QR claim pass', 'QR claim pass'),
    t('Enrollment or documents', 'Enrollment o dokumento'),
    t('Wallet record', 'Rekord sa wallet'),
    t('Other concern', 'Laing kabalaka'),
  ];
  const chooseTopic = (value: string) => {
    setTopic(value);
    if (!draft.trim() || topics.some(item => draft.trim() === `${item}:`)) setDraft(`${value}: `);
  };
  return <>
    {!selectedId && <ScreenIntro iconName="user" size={60} title={t('Get help from staff', 'Pangayo og tabang sa staff')}
      subtitle={t('Your concern will be forwarded to authorized support staff.', 'Ipasa ang imong kabalaka sa awtorisadong support staff.')} />}
    <Notice>{t('Send a concern to authorized staff. Replies are not instant; refresh to check for updates. Do not include passwords, codes or ID numbers.', 'Tipigan ang imong kabalaka alang sa awtorisadong staff. Dili dayon ang tubag; i-refresh aron masusi ang mga update. Ayaw iapil ang password, code o numero sa ID.')}</Notice>
    {!!error && <Notice tone="error">{error}</Notice>}
    {selectedId ? <>
      <Button variant="outline" disabled={sending} onPress={() => { ++threadRead.current; setLoadingThread(false); setSelectedId(null); setThread(null); setDraft(''); attempt.current = null; void loadList(); }}>{t('Back to requests', 'Balik sa mga request')}</Button>
      {loadingThread && <Notice persist>{t('Loading conversation…', 'Gikuha ang panag-istorya…')}</Notice>}
      {thread && <>
        <Card style={{ gap: 8 }}>
          <Badge tone={thread.request.status === 'resolved' ? 'success' : thread.request.status === 'ended' ? 'neutral' : 'warning'}>{status(thread.request.status)}</Badge>
          <Txt variant="small" selectable>{t('Request reference', 'Reference sa request')}: {thread.request.id}</Txt>
          <Txt variant="small">{t('Updated', 'Gi-update')}: {formatDateTime(thread.request.updatedAt)}</Txt>
          <Txt variant="small">{t('Retained until', 'Tipigan hangtod')}: {formatDateTime(thread.request.retentionUntil)}</Txt>
        </Card>
        {thread.messages.map(message => {
          const mine = message.role === 'user';
          return <View key={message.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
            <Txt variant="small" style={{ marginHorizontal: 6 }}>{message.role === 'staff' ? t('Staff reply', 'Tubag sa staff') : mine ? t('You', 'Ikaw') : t('Assistant', 'Assistant')}</Txt>
            <View style={{ maxWidth: '86%', borderRadius: 20, paddingVertical: 12, paddingHorizontal: 15,
              backgroundColor: mine ? c.primary : c.card, borderWidth: mine ? 0 : 1, borderColor: c.outline,
              borderBottomRightRadius: mine ? 6 : 20, borderBottomLeftRadius: mine ? 20 : 6 }}>
              <Txt selectable style={{ color: mine ? c.onPrimary : c.text }}>{message.text}</Txt>
            </View>
            <Txt variant="small" style={{ fontSize: 12, marginHorizontal: 6 }}>{formatDateTime(message.createdAt)}</Txt>
          </View>;
        })}
        {!thread.request.canReply && <Notice>{t('This request cannot accept more replies. You can create a new request if you still need help.', 'Dili na makadawat og dugang tubag kini nga request. Paghimo og bag-ong request kon kinahanglan pa og tabang.')}</Notice>}
      </>}
      <Button variant="outline" loading={loadingThread} disabled={sending} onPress={() => void loadThread(selectedId)}>{t('Refresh conversation', 'I-refresh ang panag-istorya')}</Button>
    </> : <>
      <SectionHeader title={t('New concern', 'Bag-ong kabalaka')} />
      <Txt variant="label">{t('Concern type', 'Klase sa kabalaka')}</Txt>
      <View accessibilityRole="radiogroup" style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
        {topics.map(item => <Chip key={item} label={item} selected={topic === item} onPress={() => chooseTopic(item)} />)}
      </View>
    </>}
    {(!selectedId || thread?.request.canReply) && <View style={{ gap: 8 }}>
      <Txt variant="label">{selectedId ? t('Your reply', 'Imong tubag') : t('Describe your concern', 'Ihulagway ang imong kabalaka')}</Txt>
      <TextInput accessibilityLabel={selectedId ? t('Your reply', 'Imong tubag') : t('Describe your concern', 'Ihulagway ang imong kabalaka')}
        value={draft} onChangeText={setDraft} multiline maxLength={1000} editable={!sending}
        placeholder={t('For example: I need help with my enrollment.', 'Pananglitan: Kinahanglan ko og tabang sa akong enrollment.')} placeholderTextColor={c.muted}
        style={[styles.input, { minHeight: 120, textAlignVertical: 'top' }]} />
      <Txt variant="small" style={{ textAlign: 'right' }}>{draft.length}/1000</Txt>
      <Button loading={sending} disabled={!draft.trim() || loadingThread} onPress={() => void send()}>{selectedId ? t('Send reply', 'Ipadala ang tubag') : t('Send to staff', 'Ipadala sa staff')}</Button>
    </View>}
    {!selectedId && <>
      <SectionHeader title={t('Your requests', 'Imong mga request')} />
      <Button variant="outline" loading={loading} disabled={sending} onPress={() => void loadList(list?.pagination.page ?? 1)}>{t('Refresh requests', 'I-refresh ang mga request')}</Button>
      {!loading && !error && list?.requests.length === 0 && <EmptyState title={t('No requests yet', 'Wala pay request')}
        body={t('No saved requests yet. Send a concern above when you need help.', 'Wala pay natipig nga request. Ipadala ang kabalaka sa ibabaw kon kinahanglan og tabang.')} />}
      {list?.requests.map(item => <Card key={item.id} style={{ gap: 10 }}>
        <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }]}>
          <Badge tone={item.status === 'resolved' ? 'success' : item.status === 'ended' ? 'neutral' : 'warning'}>{status(item.status)}</Badge>
          <Txt variant="small">{formatDateTime(item.updatedAt)}</Txt>
        </View>
        <Txt variant="label" numberOfLines={3}>{item.subject}</Txt>
        <Button variant="outline" disabled={sending} onPress={() => open(item.id)}>{t('Open request', 'Ablihi ang request')}</Button>
      </Card>)}
      {list && list.pagination.totalPages > 1 && <>
        <Txt variant="small">{t('Page', 'Pahina')} {list.pagination.page}/{list.pagination.totalPages}</Txt>
        <Button variant="outline" disabled={loading || sending || list.pagination.page <= 1} onPress={() => void loadList(list.pagination.page - 1)}>{t('Previous', 'Miagi')}</Button>
        <Button variant="outline" disabled={loading || sending || list.pagination.page >= list.pagination.totalPages} onPress={() => void loadList(list.pagination.page + 1)}>{t('Next', 'Sunod')}</Button>
      </>}
    </>}
  </>;
}
