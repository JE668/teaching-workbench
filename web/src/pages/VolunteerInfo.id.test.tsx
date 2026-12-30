import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import VolunteerInfo from './VolunteerInfo';

const get = vi.fn();
const post = vi.fn();

vi.mock('../api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));

describe('VolunteerInfo two-tab switch', () => {
  it('分数线切到招生计划会重新拉数据', async () => {
    get.mockResolvedValue([]);
    render(<VolunteerInfo />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '分数线') as HTMLElement);
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '招生计划') as HTMLElement);
    });
    const urls = get.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain('/volunteer/scores?year=2026&type=A');
    expect(urls).toContain('/volunteer/plans?year=2026');
  });
});
