import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { FeedbackCategoryFields, feedbackSubmissionCategories } from './feedback-form';

const systems = ['accuracy', 'cost', 'usefulness'];
const digital = [
  'duplicate detection',
  'file classification',
  'missing folder',
  'proposed location',
  'security finding',
  'software inventory',
  'storage recommendation',
  'unsafe action',
];

function renderFields(positive: boolean, categories: string[]) {
  return renderToStaticMarkup(
    <FeedbackCategoryFields
      positive={positive}
      categories={categories}
      selected={[]}
      onChange={() => {}}
    />,
  );
}

it('shows the Systems and Digital Estate choices for negative feedback', () => {
  vi.stubGlobal('React', React);
  try {
    for (const categories of [systems, digital]) {
      const html = renderFields(false, categories);
      expect(html).toContain('What needs improvement?');
      expect(html.match(/type="checkbox"/g)).toHaveLength(categories.length);
      for (const category of categories) expect(html).toContain(category);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('explains missing categories and hides choices for Helpful', () => {
  vi.stubGlobal('React', React);
  try {
    const empty = renderFields(false, []);
    expect(empty).toContain('optional feedback');
    expect(empty).not.toContain('<fieldset');
    expect(renderFields(true, systems)).toBe('');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('submits uncategorised feedback and excludes hidden or obsolete selections', () => {
  expect(feedbackSubmissionCategories(false, [], [])).toEqual([]);
  expect(feedbackSubmissionCategories(true, ['accuracy'], systems)).toEqual([]);
  expect(feedbackSubmissionCategories(false, ['accuracy', 'cost'], ['cost'])).toEqual(['cost']);
});
