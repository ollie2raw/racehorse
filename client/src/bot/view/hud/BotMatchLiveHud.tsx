import type { RefObject } from 'react';
import { AnimatedScore } from '../../../components';
import { OpponentChip } from '../../../components/OpponentChip';
import type { FritzTier } from '../../../modules/fritz/fritzConfig.ts';
import TileRack from '../../../components/TileRack.tsx';
import type { BotMatchState } from '../../botEngine.ts';
import { formatGhostName } from '../utils/botMatchViewFormatters.tsx';

type BotMatchLiveHudProps = {
  opponentLabel: string;
  /** Fritz tier colour, 'fritz' for a neutral Fritz mark, or null for no chip. */
  opponentChip?: FritzTier | 'fritz' | null;
  ghostSubLabel: string | null;
  opponentPillRef: RefObject<HTMLButtonElement | null>;
  match: BotMatchState;
  botTurn: boolean;
  onOpenScoreTrack: () => void;
  drawStepBotHandCount?: number | null;
  /** Hide opponent rack during pregame draw — hands are not dealt yet. */
  hideTileRack?: boolean;
};

export function BotMatchLiveHudLeft({
  opponentLabel,
  opponentChip = null,
  ghostSubLabel,
  opponentPillRef,
  match,
  botTurn,
  onOpenScoreTrack,
  drawStepBotHandCount = null,
  hideTileRack = false,
}: BotMatchLiveHudProps) {
  const botHandCount = drawStepBotHandCount ?? match.players.bot.hand.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <button
        type="button"
        className={`wl-player-pill wl-player-pill-btn rh-hud-pill score-card${botTurn ? ' is-active-turn' : ''}`}
        ref={opponentPillRef}
        onClick={onOpenScoreTrack}
        aria-label="Open score track"
      >
        <div className="wl-player-card-content">
          {opponentChip ? (
            <OpponentChip name={opponentLabel} tier={opponentChip === 'fritz' ? undefined : opponentChip} />
          ) : null}
          <div className="wl-player-card-text">
            {ghostSubLabel ? (
              <span className="wl-player-subtitle">{formatGhostName(ghostSubLabel)}</span>
            ) : null}
            <span className="rh-opp-name-wrap">
              <span className="wl-player-label rh-hud-label">{opponentLabel}</span>
            </span>
          </div>
          <AnimatedScore value={match.players.bot.score} className="wl-player-score rh-hud-score" />
        </div>
      </button>
      {hideTileRack ? null : (
        <TileRack count={botHandCount} isActive={botTurn} variant="default" />
      )}
    </div>
  );
}

export function BotMatchLiveHudRight({
  match,
  botTurn,
  onOpenScoreTrack,
}: Pick<BotMatchLiveHudProps, 'match' | 'botTurn' | 'onOpenScoreTrack'>) {
  return (
    <button
      type="button"
      className={`wl-player-pill wl-player-pill-btn rh-hud-pill score-card is-you${!botTurn ? ' is-active-turn' : ''}`}
      onClick={onOpenScoreTrack}
      aria-label="Open score track"
    >
      <div className="wl-player-card-content">
        <div className="wl-player-card-text">
          <span className="wl-player-label rh-hud-label">You</span>
        </div>
        <AnimatedScore value={match.players.you.score} className="wl-player-score rh-hud-score" />
      </div>
    </button>
  );
}