import type { CSSProperties, ReactNode } from 'react';
import './railNotices.css';

export interface InGameBoardHudProps {
  leftSlot?: ReactNode;
  centerSlot?: ReactNode;
  rightSlot?: ReactNode;
  /**
   * Which cluster holds the empty slot the OPEN pill is drawn into on the installed phone app in landscape (useHudMetaSlot). It is
   * the side with room: the multiplayer HUD's centre status chip is wide, and Play vs Fritz keeps its history stepper on the right.
   */
  metaSlotSide?: 'left' | 'right';
  /**
   * Everything that announces itself over a live match (opponent disconnected, idle-forfeit warning, reconnecting bar). The rail owns where they
   * go: stacked in one column directly under the rail, so none of them can sit on the turn pill, the OPEN chip, the scores or each other.
   * Notices render here, never as their own `position: fixed` element.
   */
  notices?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function InGameBoardHud({
  leftSlot,
  centerSlot,
  rightSlot,
  metaSlotSide = 'right',
  notices,
  className,
  style,
}: InGameBoardHudProps) {
  const metaSlot = <div className={`rh-hud-meta-slot rh-hud-meta-slot--${metaSlotSide}`} data-ui="hud-meta-slot" />;
  return (
    <div
      className={`wl-top-rail bot-top-rail rh-hud-rail${className ? ` ${className}` : ''}`}
      data-ui="hud"
      style={style}
    >
      {leftSlot ? (
        <div className="bot-hud-left-cluster" style={{ gridColumn: 1 }}>
          {leftSlot}
          {metaSlotSide === 'left' ? metaSlot : null}
        </div>
      ) : null}

      {centerSlot ? centerSlot : null}

      {rightSlot ? (
        <div className="bot-hud-right-cluster" style={{ gridColumn: 3, justifySelf: 'end' }}>
          {metaSlotSide === 'right' ? metaSlot : null}
          {rightSlot}
        </div>
      ) : null}

      <div className="rh-rail-notices" data-ui="rail-notices">{notices}</div>
    </div>
  );
}
