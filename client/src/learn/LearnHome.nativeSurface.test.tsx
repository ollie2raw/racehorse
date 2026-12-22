// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LearnHome from './LearnHome';
import { AuthProvider } from '../auth/useAuth';

vi.mock('../screens/RacehorseHomeArt.css', () => ({}));
vi.mock('../screens/SinglePlayerModes.css', () => ({}));
vi.mock('./learn.css', () => ({}));
vi.mock('./lessonV2', () => ({
  resolveGuidedMatchStart: vi.fn(() => ({ route: 'v2' as const, error: null })),
  loadV2AuthoringSession: vi.fn(() => null),
  loadV2FrozenLesson: vi.fn(() => null),
  freezeV2Lesson: vi.fn(),
}));

// As production wires it (App.tsx: canOpenHowToPlayPreview = true), so How to Play is open.
const liveProps = { onBack: vi.fn(), onNavigate: vi.fn(), canOpenHowToPlay: true, onOpenHowToPlay: vi.fn() };

// Lesson Library is OUT of v1 (docs/LAUNCH_V1.md section 3), so no platform shows a placeholder card.
describe('LearnHome: no placeholder cards', () => {
  it('shows only the three open modes and no Coming Soon card', () => {
    const { container } = render(<LearnHome {...liveProps} />, { wrapper: AuthProvider });

    expect(screen.queryByRole('heading', { name: 'Lesson Library' })).toBeNull();
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'How to Play',
      'Guided Match',
      'The Lab',
    ]);
    expect(container.querySelector('.learn-hub-grid--trio')).toBeTruthy();
  });
});
