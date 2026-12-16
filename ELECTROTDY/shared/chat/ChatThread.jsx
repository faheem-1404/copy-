/**
 * Shared order-chat thread UI — used by MyOrdersPage (customer), the vendor
 * portal order modal (vendor) and CoordinatorDashboard (admin).
 *
 * Behaviour:
 *   • live thread + messages via onSnapshot; opening the thread clears the
 *     viewer's unread counter
 *   • sending: translate first (bidirectional targets), fall back to raw
 *     text on any API failure — the message ALWAYS goes through
 *   • rendering: sender sees their own `original`, the other side sees the
 *     translated `text`; admins default to the `en` view with an
 *     EN ⇄ Original toggle
 *   • images: pick → compress → Firebase Storage → message imageUrl
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, Send, ImagePlus, Loader2, Languages, ShieldCheck } from 'lucide-react';
import { auth } from '~app/firebase';
import {
  subscribeThread,
  subscribeMessages,
  sendChatMessage,
  markThreadRead,
  MAX_TEXT,
} from './firebase-ops';
import { translateText } from './translate';
import { uploadChatImage } from './uploads';
import './chat.css';

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function formatTime(value) {
  const d = toDate(value);
  if (!d) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

/** Idempotency key for one send attempt — a retry upserts, never duplicates. */
function newMsgId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* older browsers / insecure context */
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ChatThread({
  orderId,
  orderRef,
  role,
  uid,
  preferredLang = 'en',
  customerName = '',
  vendorName = '',
  vendorLang: initialVendorLang = 'en',
  onThreadChange,
  autoFocus = false,
  quickReplies = null,
}) {
  const [thread, setThread] = useState(null);
  const [messages, setMessages] = useState([]);
  // {text, tone: 'error'|'info'} — rendered in the single existing
  // `.chat-error` slot so the layout never changes.
  const [feedback, setFeedback] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [zoomImage, setZoomImage] = useState(null);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  // In-flight / failed sends keyed by content → the doc id used for them, so
  // pressing send again after a flaky failure rewrites the same document.
  const pendingRef = useRef(new Map());

  /* ── Live data ── */
  const onThreadRef = useRef(onThreadChange);
  onThreadRef.current = onThreadChange;
  useEffect(() => {
    setFeedback(null);
    const un1 = subscribeThread(
      orderId,
      (t) => {
        setThread(t);
        if (onThreadRef.current) onThreadRef.current(t);
      },
      (e) => console.warn('thread subscription:', e)
    );
    const un2 = subscribeMessages(
      orderId,
      setMessages,
      (e) => {
        console.warn('messages subscription:', e);
        const code = e?.code || 'unknown';
        const msg = e?.message || '';
        // Precedence bug fix: `msg || code === 'permission-denied' ?` used to
        // label EVERY error "Access denied". Surface the real code instead.
        setFeedback({
          tone: 'error',
          text:
            code === 'permission-denied'
              ? 'Access denied – check rules.'
              : code === 'not-found'
                ? 'Thread or messages not found.'
                : code === 'unavailable'
                  ? 'Firestore offline / no connection.'
                  : msg
                    ? `${code}: ${msg}`
                    : 'Could not load messages.',
        });
      }
    );
    return () => {
      un1();
      un2();
    };
  }, [orderId]);

  /* ── Opening the thread clears this viewer's badge ── */
  const myUnread = thread?.unread?.[role] || 0;
  useEffect(() => {
    if (myUnread > 0 && orderId && role) markThreadRead(orderId, role);
  }, [myUnread, orderId, role]);

  /* ── Neutral delivery notes clear themselves; errors stay until resolved ── */
  useEffect(() => {
    if (feedback?.tone !== 'info') return undefined;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  /* ── Keep the latest message in view ── */
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const vendorLang = thread?.vendorLang || initialVendorLang;

  const threadExtra = useMemo(() => {
    const extra = {};
    if (role === 'customer') {
      extra.customerUid = uid || '';
      extra.customerAlias = customerName || `Customer · ${orderRef || ''}`;
    }
    if (role === 'vendor') {
      extra.vendorId = uid || '';
      extra.vendorName = vendorName || '';
      extra.vendorLang = preferredLang || 'en';
    }
    if (orderRef) extra.orderRef = orderRef;
    return extra;
  }, [role, uid, customerName, vendorName, preferredLang, orderRef]);

  /* ── Send ── */
  const send = useCallback(
    async (overrideText, imageUrl) => {
      const raw = String(overrideText ?? draft).trim();
      if ((!raw && !imageUrl) || sending) return;
      setSending(true);

      // Same content + same attachment = same logical message. Reusing the
      // id across a retry makes the write an upsert, so a network hiccup
      // after the first attempt can never produce a duplicate bubble.
      const pendingKey = `${orderId} ${raw} ${imageUrl || ''}`;
      if (!pendingRef.current.has(pendingKey)) pendingRef.current.set(pendingKey, newMsgId());
      const msgId = pendingRef.current.get(pendingKey);

      try {
        let translations = null;
        if (raw) {
          const targets =
            role === 'customer'
              ? ['en', vendorLang && vendorLang !== 'en' ? vendorLang : null].filter(Boolean)
              : ['en'];
          try {
            const idToken = await auth.currentUser?.getIdToken();
            translations = await translateText(raw, targets, idToken);
          } catch (e) {
            console.warn('translate failed, sending raw:', e);
            translations = null;
          }
        }
        const res = await sendChatMessage({
          orderId,
          role,
          uid,
          text: raw,
          translations,
          imageUrl,
          threadExtra,
          msgId,
        });
        pendingRef.current.delete(pendingKey);
        setDraft('');
        // Primary chat write rejected → the identical payload landed in the
        // independent Order Notes channel. Neutral status, same slot.
        setFeedback(
          res?.via === 'notes' ? { tone: 'info', text: 'Saved to Order Notes.' } : null
        );
      } catch (e) {
        console.error('send failed:', e);
        // Keep the real Firestore code visible — "could not be sent" alone
        // hides whether this is rules, offline or a bad payload.
        setFeedback({
          tone: 'error',
          text: e?.code
            ? `Message could not be sent — ${e.code}${e.message ? `: ${e.message}` : ''}`
            : 'Message could not be sent — please try again.',
        });
      } finally {
        setSending(false);
      }
    },
    [draft, sending, role, uid, vendorLang, orderId, threadExtra]
  );

  const onPickImage = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setAttaching(true);
      try {
        const url = await uploadChatImage(orderId, file);
        await send('', url);
      } catch (err) {
        console.error('image upload failed:', err);
        setFeedback({ tone: 'error', text: 'Image could not be sent (max 8MB, images only).' });
      } finally {
        setAttaching(false);
      }
    },
    [orderId, send]
  );

  /* ── Render helpers ── */
  const visibleText = useCallback(
    (m) => {
      const mine = m.senderUid && m.senderUid === uid;
      if (role === 'admin') {
        if (m.senderRole === 'customer') return showOriginal ? m.original : m.en;
        return showOriginal && m.original ? m.original : m.en || m.text;
      }
      if (mine) return m.original || m.text;
      return m.text || m.en;
    },
    [role, uid, showOriginal]
  );

  const groups = useMemo(() => {
    return messages.map((m) => {
      const mine =
        (role === 'admin' && m.senderRole === 'admin') ||
        (!!m.senderUid && m.senderUid === uid && m.senderRole === role);
      return { ...m, mine, isSystem: m.senderRole === 'system' };
    });
  }, [messages, role, uid]);

  return (
    <div className="chat-root">
      <div className="chat-head">
        <span className="chat-head-icon">
          <MessageCircle size={14} />
        </span>
        <div className="chat-head-copy">
          <strong>Chat about {orderRef ? `order ${orderRef}` : 'this order'}</strong>
          <span>
            <ShieldCheck size={11} /> No phone numbers are shared here · messages auto-translate
          </span>
        </div>
        {role === 'admin' && (
          <button
            type="button"
            className={`chat-lang-toggle${showOriginal ? ' is-on' : ''}`}
            onClick={() => setShowOriginal((v) => !v)}
            title="Switch between English and the original wording"
          >
            <Languages size={13} />
            {showOriginal ? 'Original' : 'English'}
          </button>
        )}
      </div>

      <div className="chat-scroll" role="log" aria-label="Order messages">
        {feedback && (
          <div className={`chat-error${feedback.tone === 'info' ? ' chat-error--info' : ''}`}>
            {feedback.text}
          </div>
        )}
        {!feedback && messages.length === 0 && (
          <div className="chat-empty">
            <MessageCircle size={22} />
            <p>
              Messages sent here reach the team for this order. Everything is translated to a common
              language automatically — no phone numbers needed.
            </p>
          </div>
        )}
        {groups.map((m) =>
          m.isSystem ? (
            <div key={m.id} className="chat-sys">
              {m.en || m.text}
            </div>
          ) : (
            <div key={m.id} className={`chat-bub ${m.mine ? 'mine' : 'theirs'} role-${m.senderRole}`}>
              {!m.mine && <span className="chat-who">{m.senderAlias}</span>}
              <p>{visibleText(m)}</p>
              {m.imageUrl && (
                <button type="button" className="chat-img-btn" onClick={() => setZoomImage(m.imageUrl)}>
                  <img src={m.imageUrl} alt="Shared attachment" loading="lazy" />
                </button>
              )}
              <span className="chat-meta">
                {formatTime(m.createdAt)}
                {m.needsTranslation && (
                  <em
                    className="chat-nt"
                    title="Automatic translation was unavailable — this bubble shows the original wording."
                  >
                    🌐 not translated
                  </em>
                )}
              </span>
            </div>
          )
        )}
        <div ref={bottomRef} />
      </div>

      <div className="chat-composer">
        {quickReplies?.length ? (
          <div className="chat-quick" role="group" aria-label="Quick replies">
            {quickReplies.map((q) => (
              <button
                key={q}
                type="button"
                className="chat-quick-chip"
                disabled={sending || attaching}
                onClick={() => setDraft(q)}
                title="Fills the message box — edit before sending"
              >
                {q}
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className="chat-attach"
          onClick={() => fileRef.current?.click()}
          disabled={sending || attaching}
          aria-label="Attach a photo"
          title="Send a photo"
        >
          {attaching ? <Loader2 size={16} className="chat-spin" /> : <ImagePlus size={16} />}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={onPickImage}
        />
        <textarea
          ref={inputRef}
          className="chat-input"
          rows={1}
          placeholder={`Message the team… (${role === 'customer' ? 'English or your language' : 'will be translated'})`}
          value={draft}
          maxLength={MAX_TEXT}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button
          type="button"
          className="chat-send"
          onClick={() => send()}
          disabled={sending || attaching || !draft.trim()}
          aria-label="Send message"
        >
          {sending ? <Loader2 size={16} className="chat-spin" /> : <Send size={16} />}
        </button>
      </div>

      {zoomImage && (
        <div className="chat-zoom" role="dialog" aria-modal="true" onClick={() => setZoomImage(null)}>
          <img src={zoomImage} alt="Attachment" />
        </div>
      )}
    </div>
  );
}
