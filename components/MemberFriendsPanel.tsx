'use client';

// components/MemberFriendsPanel.tsx
// 参加者チャットハブの友達欄:
// - 自分の QR（読み取ってもらうと即つながる）と友達追加ボタン
// - 友達申請を受けるかどうかのオンオフ（既定オフ）
// - 届いた友達申請の承諾・辞退
// - 友達一覧（左スワイプで削除ボタン。消すと相手側からも消える）
import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { chatIconOrDefault, isChatIconImageUrl } from '@/lib/chat-hub';

export interface MemberFriendViewItem {
  otherMemberId: string;
  otherName: string;
  otherIconUrl: string | null;
  status: 'pending' | 'accepted';
  outgoing: boolean;
  threadId: string | null;
  updatedAt: string;
}

export interface MemberFriendThreadPreview {
  preview: string;
  unread: number;
}

function FriendAvatar({ iconUrl }: { iconUrl: string | null }) {
  const icon = chatIconOrDefault(iconUrl, '👤');
  return (
    <span
      aria-hidden
      style={{
        flexShrink: 0,
        width: 48,
        height: 48,
        borderRadius: '50%',
        backgroundColor: '#262626',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 23,
        overflow: 'hidden',
      }}
    >
      {isChatIconImageUrl(icon) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={icon}
          alt=""
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      ) : (
        icon
      )}
    </span>
  );
}

export function MemberFriendsPanel({
  locale,
  eventId,
  registered,
  acceptRequests,
  friendCode,
  friends,
  friendRequests,
  outgoingFriendRequests,
  threadPreviews,
  busy,
  onToggleAcceptRequests,
  onRespondRequest,
  onDeleteFriend,
}: {
  locale: Locale;
  eventId: string;
  registered: boolean;
  acceptRequests: boolean;
  friendCode: string;
  friends: MemberFriendViewItem[];
  friendRequests: MemberFriendViewItem[];
  outgoingFriendRequests: MemberFriendViewItem[];
  threadPreviews: Record<string, MemberFriendThreadPreview>;
  busy: boolean;
  onToggleAcceptRequests: (acceptRequests: boolean) => void;
  onRespondRequest: (otherMemberId: string, accept: boolean) => void;
  onDeleteFriend: (otherMemberId: string) => void;
}) {
  const [showQr, setShowQr] = useState(false);
  const [origin, setOrigin] = useState('');
  const [openDeleteId, setOpenDeleteId] = useState<string | null>(null);
  const swipeStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const qrUrl =
    origin && friendCode
      ? `${origin}/e/${eventId}/chat/friend?code=${encodeURIComponent(friendCode)}`
      : '';

  return (
    <section
      style={{
        marginTop: 16,
        border: '1px solid #262626',
        borderRadius: 16,
        padding: '14px 14px 8px',
        backgroundColor: '#111111',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, flex: 1 }}>
          {uiText(locale, 'friendTitle')}
          {friendRequests.length > 0 && (
            <span
              style={{
                marginLeft: 8,
                backgroundColor: '#dc2626',
                color: '#fff',
                fontSize: 12,
                fontWeight: 800,
                borderRadius: 999,
                padding: '2px 8px',
                verticalAlign: 'middle',
              }}
            >
              {friendRequests.length}
            </span>
          )}
        </h2>
        {registered && friendCode && (
          <button
            type="button"
            onClick={() => setShowQr((current) => !current)}
            style={{
              padding: '8px 14px',
              fontSize: 13,
              fontWeight: 800,
              borderRadius: 999,
              border: 'none',
              backgroundColor: '#19b8a6',
              color: '#ffffff',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {uiText(locale, 'friendAdd')}
          </button>
        )}
      </div>

      {!registered && (
        <p style={{ fontSize: 13.5, color: '#a3a3a3', margin: '10px 0 8px' }}>
          {uiText(locale, 'friendRegisterFirst')}{' '}
          <a href={`/e/${eventId}`} style={{ color: '#7dd3c8', fontWeight: 700 }}>
            {uiText(locale, 'friendRegisterButton')}
          </a>
        </p>
      )}

      {registered && showQr && qrUrl && (
        <div style={{ textAlign: 'center', padding: '14px 0 8px' }}>
          <div
            style={{
              display: 'inline-block',
              backgroundColor: '#ffffff',
              padding: 12,
              borderRadius: 16,
              lineHeight: 0,
            }}
          >
            <QRCodeSVG value={qrUrl} size={196} />
          </div>
          <p style={{ fontSize: 13, color: '#d4d4d4', margin: '10px 0 4px' }}>
            {uiText(locale, 'friendQrNote')}
          </p>
        </div>
      )}

      {registered && (
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 0',
            borderTop: '1px solid #262626',
            cursor: busy ? 'default' : 'pointer',
          }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>
              {uiText(locale, 'friendAcceptRequests')}
            </span>
            <span
              style={{
                display: 'block',
                fontSize: 12,
                color: '#a3a3a3',
                marginTop: 2,
              }}
            >
              {uiText(locale, 'friendAcceptRequestsNote')}
            </span>
          </span>
          <input
            type="checkbox"
            checked={acceptRequests}
            disabled={busy}
            onChange={(event) =>
              onToggleAcceptRequests(event.target.checked)
            }
            style={{ width: 22, height: 22, accentColor: '#19b8a6' }}
          />
        </label>
      )}

      {friendRequests.length > 0 && (
        <div style={{ borderTop: '1px solid #262626', paddingTop: 10 }}>
          <h3 style={{ fontSize: 13.5, fontWeight: 800, margin: '0 0 4px' }}>
            {uiText(locale, 'friendRequests')}
          </h3>
          {friendRequests.map((request) => (
            <div
              key={request.otherMemberId}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '9px 0',
              }}
            >
              <FriendAvatar iconUrl={request.otherIconUrl} />
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 15,
                  fontWeight: 700,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {request.otherName ||
                  uiText(locale, 'chatMemberNameFallback')}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onRespondRequest(request.otherMemberId, true)
                }
                style={{
                  padding: '8px 12px',
                  fontSize: 13,
                  fontWeight: 800,
                  borderRadius: 999,
                  border: 'none',
                  backgroundColor: '#19b8a6',
                  color: '#ffffff',
                  cursor: 'pointer',
                }}
              >
                {uiText(locale, 'friendAccept')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onRespondRequest(request.otherMemberId, false)
                }
                style={{
                  padding: '8px 12px',
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 999,
                  border: '1px solid #404040',
                  backgroundColor: '#171717',
                  color: '#f5f5f5',
                  cursor: 'pointer',
                }}
              >
                {uiText(locale, 'friendDecline')}
              </button>
            </div>
          ))}
        </div>
      )}

      {outgoingFriendRequests.length > 0 && (
        <p style={{ fontSize: 12.5, color: '#a3a3a3', margin: '8px 0' }}>
          {uiText(locale, 'friendPendingOutgoing')}:{' '}
          {outgoingFriendRequests
            .map(
              (request) =>
                request.otherName ||
                uiText(locale, 'chatMemberNameFallback'),
            )
            .join('、')}
        </p>
      )}

      <div style={{ borderTop: '1px solid #262626', paddingTop: 6 }}>
        {friends.length === 0 ? (
          <p style={{ fontSize: 13.5, color: '#a3a3a3', margin: '8px 0' }}>
            {uiText(locale, 'friendEmpty')}
          </p>
        ) : (
          <>
            {friends.map((friend) => {
              const preview = threadPreviews[friend.otherMemberId];
              const deleteOpen = openDeleteId === friend.otherMemberId;
              return (
                <div
                  key={friend.otherMemberId}
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    borderBottom: '1px solid #262626',
                  }}
                >
                  <button
                    type="button"
                    disabled={busy}
                    tabIndex={deleteOpen ? 0 : -1}
                    aria-hidden={!deleteOpen}
                    onClick={() => onDeleteFriend(friend.otherMemberId)}
                    style={{
                      position: 'absolute',
                      top: 0,
                      right: 0,
                      bottom: 0,
                      width: 84,
                      border: 'none',
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      fontSize: 14,
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {uiText(locale, 'friendDelete')}
                  </button>
                  <a
                    href={
                      friend.threadId
                        ? `/e/${eventId}/chat/member/${friend.threadId}`
                        : `/e/${eventId}/chat`
                    }
                    onClick={(event) => {
                      if (deleteOpen) {
                        event.preventDefault();
                        setOpenDeleteId(null);
                      }
                    }}
                    onPointerDown={(event) => {
                      swipeStartXRef.current = event.clientX;
                    }}
                    onPointerUp={(event) => {
                      const startX = swipeStartXRef.current;
                      const endX = event.clientX;
                      swipeStartXRef.current = null;
                      if (startX === null || endX === undefined) return;
                      if (endX - startX < -40) {
                        setOpenDeleteId(friend.otherMemberId);
                      } else if (endX - startX > 40) {
                        setOpenDeleteId(null);
                      }
                    }}
                    style={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 4px',
                      backgroundColor: '#111111',
                      color: '#f5f5f5',
                      textDecoration: 'none',
                      transform: deleteOpen
                        ? 'translateX(-84px)'
                        : 'translateX(0)',
                      transition: 'transform 160ms ease',
                      boxSizing: 'border-box',
                    }}
                  >
                    <FriendAvatar iconUrl={friend.otherIconUrl} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          display: 'block',
                          fontSize: 15,
                          fontWeight: 700,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {friend.otherName ||
                          uiText(locale, 'chatMemberNameFallback')}
                      </span>
                      {preview?.preview && (
                        <span
                          style={{
                            display: 'block',
                            fontSize: 12.5,
                            color: '#a3a3a3',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            marginTop: 1,
                          }}
                        >
                          {preview.preview}
                        </span>
                      )}
                    </span>
                    {(preview?.unread ?? 0) > 0 && (
                      <span
                        style={{
                          backgroundColor: '#dc2626',
                          color: '#fff',
                          fontSize: 11.5,
                          fontWeight: 800,
                          borderRadius: 999,
                          padding: '1px 7px',
                        }}
                      >
                        {preview?.unread}
                      </span>
                    )}
                  </a>
                </div>
              );
            })}
            <p style={{ fontSize: 11.5, color: '#737373', margin: '8px 0' }}>
              {uiText(locale, 'friendSwipeDeleteNote')}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
