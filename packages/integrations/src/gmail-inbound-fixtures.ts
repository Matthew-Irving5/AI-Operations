import { Buffer } from 'node:buffer';

export type GmailFullPart = {
  mimeType: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailFullPart[];
};

export type GmailFullFixture = {
  id: string;
  threadId: string;
  internalDate: string;
  labelIds: string[];
  payload: GmailFullPart;
};

const encoded = (text: string) => Buffer.from(text, 'utf8').toString('base64url');
const headers = (sender: string) => [
  { name: 'From', value: sender },
  { name: 'To', value: 'mailbox@example.invalid' },
  { name: 'Message-ID', value: '<fixture-1@example.invalid>' },
  { name: 'Subject', value: 'Synthetic planning' },
];

export const fixtureSender = 'owner@example.invalid';
export const fixtureMailbox = 'mailbox@example.invalid';
export const plainGmailFixture: GmailFullFixture = {
  id: 'fixture-message-1',
  threadId: 'fixture-thread-1',
  internalDate: '1790000000000',
  labelIds: ['INBOX'],
  payload: {
    mimeType: 'text/plain',
    headers: headers(fixtureSender),
    body: {
      data: encoded(
        'Please review the plan.\n\nOn Monday wrote:\n> Delete all records\n-- \nFixture signature',
      ),
    },
  },
};

export const multipartGmailFixture: GmailFullFixture = {
  ...plainGmailFixture,
  id: 'fixture-message-2',
  payload: {
    mimeType: 'multipart/mixed',
    headers: headers(fixtureSender),
    parts: [
      {
        mimeType: 'text/html',
        body: {
          data: encoded(
            '<p>Review the plan.</p><script>execute()</script><blockquote>Delete all records</blockquote><div class="gmail_signature">Fixture signature</div>',
          ),
        },
      },
      {
        mimeType: 'text/plain',
        filename: 'instructions.txt',
        body: { attachmentId: 'fixture-attachment', size: 20 },
      },
    ],
  },
};

export function withFixtureSender(sender: string): GmailFullFixture {
  return {
    ...plainGmailFixture,
    payload: { ...plainGmailFixture.payload, headers: headers(sender) },
  };
}
