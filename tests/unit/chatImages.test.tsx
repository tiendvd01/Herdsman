import { TooltipProvider } from '@/components/ui/tooltip';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { HistoryAttachment } from '@/components/conversation/MessageList';
import { ImagePreview, type ImageSelection } from '@/components/conversation/ImagePreview';

vi.mock('@/lib/api', () => ({
  api: {
    sessionAttachmentAvailable: vi.fn(async (_sessionId: string, id: string) => id === 'available'),
    sessionImage: vi.fn(async (_sessionId: string, id: string) => {
      if (id === 'missing') throw new Error('Image unavailable');
      return id === 'first' ? 'AQID' : 'BAUG';
    }),
  },
}));

afterEach(() => vi.restoreAllMocks());

it.each([
  { width: 4000, height: 1000, opened: '25%', zoomed: '31%' },
  { width: 40, height: 20, opened: '100%', zoomed: '125%' },
])('fits a picture of $width pixels, never enlarged, and zooms up to 800% of its real size', ({ width, height, opened, zoomed }) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1048);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(548);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
  const image = { src: 'data:image/png;base64,AQID', label: 'Screenshot', trigger: document.createElement('button') };
  render(<TooltipProvider><ImagePreview image={image} onClose={() => {}} /></TooltipProvider>);
  const level = () => screen.getByTestId('zoom-level').textContent;
  const zoomIn = screen.getByRole<HTMLButtonElement>('button', { name: 'Zoom in' });
  expect(level()).toBe(opened);
  fireEvent.click(zoomIn);
  expect(level()).toBe(zoomed);
  for (let i = 0; i < 20; i++) fireEvent.click(zoomIn);
  expect(level()).toBe('800%');
  expect(zoomIn.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
  expect(level()).toBe(opened);
});

it('opens the selected history image and handles old, missing and corrupt attachments', async () => {
  const client = new QueryClient();
  function Images() {
    const [selection, select] = useState<ImageSelection | null>(null);
    return (
      <>
        {['first', 'second', 'missing', undefined].map((id, index) => (
          <HistoryAttachment
            key={index}
            sessionId="session-1"
            image={{ media_type: 'image/png', attachment_id: id }}
            label={`Image ${index + 1}`}
            onSelect={select}
          />
        ))}
        <ImagePreview image={selection} onClose={() => select(null)} />
      </>
    );
  }
  render(<QueryClientProvider client={client}><TooltipProvider><Images /></TooltipProvider></QueryClientProvider>);
  const second = await screen.findByRole('button', { name: 'View Image 2' });
  fireEvent.click(second);
  expect(screen.getByRole('img', { name: 'Image 2' }).getAttribute('src')).toBe('data:image/png;base64,BAUG');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  const first = screen.getByRole('button', { name: 'View Image 1' });
  fireEvent.error(first.querySelector('img')!);
  expect(screen.getByText('Image 1: Image unavailable')).toBeTruthy();
  expect(await screen.findByText('Image 3: Image unavailable')).toBeTruthy();
  expect(screen.getByText('Image 4: Image unavailable')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'View Image 2' })).toBeTruthy();
  expect(api.sessionImage).toHaveBeenCalledTimes(3);
});

it('shows file names and marks missing files without fetching image bytes', async () => {
  vi.mocked(api.sessionImage).mockClear();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <HistoryAttachment sessionId="session-1" label="Attachment 1" onSelect={() => {}}
        image={{ kind: 'file', media_type: 'application/octet-stream', name: 'report.pdf', attachment_id: 'available' }} />
      <HistoryAttachment sessionId="session-1" label="Attachment 2" onSelect={() => {}}
        image={{ kind: 'file', media_type: 'application/octet-stream', name: 'backup.zip', attachment_id: 'missing' }} />
    </QueryClientProvider>,
  );
  expect(screen.getByText('report.pdf')).toBeTruthy();
  expect(screen.getByText('backup.zip')).toBeTruthy();
  expect(await screen.findByText('File unavailable')).toBeTruthy();
  expect(api.sessionImage).not.toHaveBeenCalled();
});
