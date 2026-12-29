'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import { readHistory } from './read-history';
import { conversationTime, managerLabel } from './conversation-sidebar';

type History = NonNullable<Awaited<ReturnType<typeof readHistory>>>;

export function Messages({ items, context }: Pick<History, 'items' | 'context'>) {
  return (
    <>
      {items
        .slice()
        .reverse()
        .map((item) => {
          const author =
            item.sender_kind === 'user'
              ? 'You'
              : managerLabel(item.manager_code ?? item.sender_kind);
          return (
            <article className="conversation-message" key={item.id}>
              <header>
                <strong>{author}</strong> · {managerLabel(item.channel)} ·{' '}
                <time dateTime={item.created_at}>{conversationTime(item.created_at)}</time>
              </header>
              {item.processing_status !== 'processed' ? (
                <p className="notice">{managerLabel(item.processing_status)}</p>
              ) : null}
              <div className="conversation-body">
                {item.body_text || 'Message content unavailable.'}
              </div>
              {item.links.length ? (
                <details>
                  <summary>Linked work ({item.links.length})</summary>
                  <ul>
                    {item.links.map((link) => {
                      const target =
                        link.entityType === 'report'
                          ? { label: 'Open report', href: '/reports?report=' + link.entityId }
                          : link.entityType === 'workflow_run'
                            ? { label: 'Open run', href: '/operations?run=' + link.entityId }
                            : context[link.entityType + ':' + link.entityId];
                      return (
                        <li key={link.id}>
                          {managerLabel(link.entityType)} ·{' '}
                          {target?.href ? (
                            <a href={target.href} target="_blank" rel="noopener noreferrer">
                              {target.label} (new tab)
                            </a>
                          ) : (
                            (target?.label ?? 'Details unavailable')
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </details>
              ) : null}
            </article>
          );
        })}
    </>
  );
}

export function Transcript({ thread, initial }: { thread: string; initial: History }) {
  const [history, setHistory] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const anchor = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && anchor.current !== null) el.scrollTop = el.scrollHeight - anchor.current;
    anchor.current = null;
  }, [history]);
  async function load(older: boolean) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const page = await readHistory(thread, older ? (history.nextCursor ?? undefined) : undefined);
      if (!page) {
        setError(true);
        return;
      }
      const el = viewport.current;
      if (older && el) anchor.current = el.scrollHeight - el.scrollTop;
      const ids = new Set(page.items.map((item) => item.id));
      const retained = history.items.filter((item) => !ids.has(item.id));
      if (
        !older &&
        history.items.length &&
        page.items.length &&
        retained.length === history.items.length
      ) {
        setError(true);
        return;
      }
      setHistory({
        ...page,
        items: older ? [...retained, ...page.items] : [...page.items, ...retained],
        context: { ...history.context, ...page.context },
        nextCursor: older || !history.items.length ? page.nextCursor : history.nextCursor,
      });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="transcript-actions">
        {history.nextCursor ? (
          <button disabled={busy} onClick={() => load(true)}>
            Earlier messages
          </button>
        ) : null}
        <button disabled={busy} onClick={() => load(false)}>
          Refresh messages
        </button>
        <button
          onClick={() => {
            const el = viewport.current;
            if (el) {
              el.focus({ preventScroll: true });
              el.scrollTop = el.scrollHeight;
            }
          }}
        >
          Jump to latest
        </button>
      </div>
      {busy ? <p role="status">Loading messages...</p> : null}
      {error ? (
        <p role="alert">
          History could not be updated. Retry or{' '}
          <a href={'/conversations?thread=' + thread}>reopen the conversation</a>.
        </p>
      ) : null}
      <div
        className="transcript"
        role="region"
        aria-label="Message history"
        tabIndex={0}
        ref={viewport}
      >
        {history.items.length ? (
          <Messages items={history.items} context={history.context} />
        ) : (
          <p>No messages yet.</p>
        )}
      </div>
    </>
  );
}
