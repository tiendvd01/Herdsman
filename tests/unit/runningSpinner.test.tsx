// The spinner for loading, and the robot that shows the state of a session.
import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { EYES, STATUS_LABEL, StatusDot } from '@/components/ui/status-dot';
import { Spinner } from '@/components/ui/spinner';

describe('running spinner', () => {
  it('spins, and stops for reduced motion', () => {
    const { container } = render(<Spinner />);
    const el = container.querySelector('[role="img"]')!;
    expect(el.getAttribute('aria-label')).toBe('Working');
    expect(el.getAttribute('class')).toContain('animate-spin');
    expect(el.getAttribute('class')).toContain('motion-reduce:animate-none');
  });

  it('Spinner accepts a custom label', () => {
    const { container } = render(<Spinner label="Agent running" />);
    expect(container.querySelector('[aria-label="Agent running"]')).not.toBeNull();
  });
});

describe('status robot', () => {
  it.each(['idle', 'asleep', 'working', 'waiting', 'blocked', 'done', 'error'] as const)('%s has its label, and only working pulses and blinks', (status) => {
    const { container } = render(<StatusDot status={status} />);
    expect(container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe(STATUS_LABEL[status]);
    expect(container.querySelector('.hs-pulse') !== null).toBe(status === 'working');
    expect([...container.querySelectorAll('.hs-eyes')].map((eyes) => eyes.getAttribute('d'))).toEqual(status === 'working' ? [EYES.working.d] : []);
  });

  it('opens only the eyes of its state, and keeps its parts so that they can blink into the next one', () => {
    const { container, rerender } = render(<StatusDot status="working" />);
    const eyes = [...container.querySelectorAll('path[d]')].slice(1);
    const open = () => eyes.filter((eye) => !eye.classList.contains('scale-y-0')).map((eye) => eye.getAttribute('d'));
    expect(open()).toEqual([EYES.working.d]);
    rerender(<StatusDot status="done" />);
    expect(eyes.every((eye) => eye.isConnected)).toBe(true);
    expect(open()).toEqual([EYES.done.d]);
  });

  it('ends the last pulse before it stops', () => {
    const { container, rerender } = render(<StatusDot status="working" />);
    rerender(<StatusDot status="done" />);
    const light = container.querySelector('.hs-pulse')!;
    expect(light).toBeTruthy();
    // React listens for the name with the prefix, as jsdom knows no animations.
    fireEvent(light, new Event('webkitAnimationIteration', { bubbles: true }));
    expect(container.querySelector('.hs-pulse')).toBeNull();
  });

  it('is hidden from screen readers without a label', () => {
    const { container } = render(<StatusDot status="error" label="" />);
    expect(container.querySelector('[role="img"]')).toBeNull();
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});
