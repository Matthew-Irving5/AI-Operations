'use client';

import { useState } from 'react';

type FeedbackFormProps = Readonly<{ reportId: string; categories: string[] }>;

export function feedbackSubmissionCategories(
  positive: boolean | null,
  selected: string[],
  available: string[],
): string[] {
  return positive === false ? selected.filter((category) => available.includes(category)) : [];
}

export function FeedbackCategoryFields({
  positive,
  categories,
  selected,
  onChange,
}: Readonly<{
  positive: boolean | null;
  categories: string[];
  selected: string[];
  onChange: (category: string) => void;
}>) {
  if (positive !== false) return null;
  if (categories.length === 0) {
    return <p>No categories are available for this report. You can add optional feedback below.</p>;
  }
  return (
    <fieldset>
      <legend>What needs improvement?</legend>
      {categories.map((category) => (
        <label key={category}>
          <input
            type="checkbox"
            checked={selected.includes(category)}
            onChange={() => onChange(category)}
          />{' '}
          {category}
        </label>
      ))}
    </fieldset>
  );
}

export function FeedbackForm({ reportId, categories }: FeedbackFormProps) {
  const [positive, setPositive] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [status, setStatus] = useState('');
  async function submit() {
    if (positive === null) return;
    setStatus('Saving feedback…');
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reportId,
        positive,
        categories: feedbackSubmissionCategories(positive, selected, categories),
        comment,
      }),
    });
    setStatus(
      response.ok ? 'Feedback saved to the workflow trace.' : 'Feedback could not be saved.',
    );
  }
  return (
    <section className="feedback" aria-label="Report feedback">
      <div>
        <button
          type="button"
          aria-pressed={positive === true}
          onClick={() => {
            setPositive(true);
            setSelected([]);
          }}
        >
          Helpful
        </button>
        <button type="button" aria-pressed={positive === false} onClick={() => setPositive(false)}>
          Needs improvement
        </button>
      </div>
      <FeedbackCategoryFields
        positive={positive}
        categories={categories}
        selected={selected}
        onChange={(category) =>
          setSelected((current) =>
            current.includes(category)
              ? current.filter((item) => item !== category)
              : [...current, category],
          )
        }
      />
      <label>
        Optional feedback
        <textarea
          value={comment}
          maxLength={2000}
          onChange={(event) => setComment(event.target.value)}
        />
      </label>
      <button type="button" disabled={positive === null} onClick={submit}>
        Submit feedback
      </button>
      <p aria-live="polite">{status}</p>
    </section>
  );
}
