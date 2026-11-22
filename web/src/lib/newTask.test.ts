import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, TITLE_MAX_LENGTH, TITLE_MIN_LENGTH, checkNewTask } from './newTask';
import type { NewTaskDraft } from './newTask';

const draft = (overrides: Partial<NewTaskDraft>): NewTaskDraft => ({
  ...EMPTY_DRAFT,
  title: 'Reconcile Q3 vendor payments',
  expertise: 'corporate_finance',
  ...overrides,
});

describe('checkNewTask', () => {
  it('accepts a complete draft and trims what it sends', () => {
    expect(checkNewTask(draft({ title: '  Audit payroll  ', description: '  March run  ' }))).toEqual({
      valid: true,
      task: {
        title: 'Audit payroll',
        description: 'March run',
        expertise: 'corporate_finance',
        priority: 'normal',
      },
    });
  });

  it('leaves an empty description out of the request', () => {
    const check = checkNewTask(draft({ description: '   ' }));
    expect(check.valid && 'description' in check.task).toBe(false);
  });

  it('accepts titles at both ends of the allowed length', () => {
    expect(checkNewTask(draft({ title: 'a'.repeat(TITLE_MIN_LENGTH) })).valid).toBe(true);
    expect(checkNewTask(draft({ title: 'a'.repeat(TITLE_MAX_LENGTH) })).valid).toBe(true);
  });

  it('rejects a title that is too short once trimmed', () => {
    expect(checkNewTask(draft({ title: ' ab ' }))).toEqual({
      valid: false,
      errors: { title: 'Give the task a title of at least 3 characters.', expertise: null },
    });
  });

  it('rejects a title that is too long, saying by how much', () => {
    expect(checkNewTask(draft({ title: 'a'.repeat(TITLE_MAX_LENGTH + 1) }))).toEqual({
      valid: false,
      errors: {
        title: 'Keep the title to 120 characters or fewer (it is 121).',
        expertise: null,
      },
    });
  });

  it('requires expertise to be chosen, and reports every problem at once', () => {
    expect(checkNewTask(EMPTY_DRAFT)).toEqual({
      valid: false,
      errors: {
        title: 'Give the task a title of at least 3 characters.',
        expertise: 'Choose the expertise this task needs.',
      },
    });
  });
});
