import { memo, useState, useCallback, useEffect } from 'react';
import { X, MousePointerClick } from 'lucide-react';
import { EXPLODED_VIEW_PARTS } from './partsData';
import './explodedView.css';

/**
 * Compute smart tooltip placement near the active component so it never clips
 * outside the workbench stage on desktop viewports.
 */
function getTooltipStyle(part) {
  const placeBelow = part.y < 36;
  const clampedX = Math.max(24, Math.min(76, part.x));
  const ty = placeBelow ? '12px' : 'calc(-100% - 14px)';
  const topPct = placeBelow ? Math.min(82, part.y + 8) : Math.max(18, part.y - 7);

  return {
    left: `${clampedX}%`,
    top: `${topPct}%`,
    '--tx': '-50%',
    '--ty': ty,
    transform: `translate(-50%, ${ty})`,
    '--tooltip-accent': part.accentColor,
  };
}

function StarterKitExplodedView({ variant = 'hero' }) {
  const [hoveredId, setHoveredId] = useState(null);
  const [pinnedId, setPinnedId] = useState(null);

  const activeId = hoveredId || pinnedId;
  const activePart = activeId
    ? EXPLODED_VIEW_PARTS.find((p) => p.id === activeId) || null
    : null;

  // Escape key dismisses keyboard/tap selection
  useEffect(() => {
    if (!pinnedId && !hoveredId) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setPinnedId(null);
        setHoveredId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinnedId, hoveredId]);

  const handlePartClick = useCallback((e, partId) => {
    e.stopPropagation();
    setPinnedId((prev) => (prev === partId ? null : partId));
  }, []);

  const handleStageDismiss = useCallback(() => {
    setPinnedId(null);
    setHoveredId(null);
  }, []);

  return (
    <div
      className={`sk-exploded-root sk-exploded-root--${variant}`}
      aria-label="Interactive exploded-view showcase of ELECTRODY Ultimate Electronics Starter Kit components"
    >
      <div
        className="sk-exploded-stage"
        onClick={handleStageDismiss}
        onMouseLeave={() => setHoveredId(null)}
      >
        {EXPLODED_VIEW_PARTS.map((part) => {
          const isActive = activeId === part.id;
          return (
            <button
              key={part.id}
              type="button"
              className={`sk-exploded-part${isActive ? ' is-active' : ''}`}
              style={{
                left: `${part.x}%`,
                top: `${part.y}%`,
                width: `${part.w}%`,
                zIndex: isActive ? 60 : part.z,
                '--part-rot': `${part.rotate}deg`,
                '--hover-color': part.accentColor,
              }}
              aria-label={`${part.name}, Quantity ${part.quantity}: ${part.purpose}`}
              aria-pressed={pinnedId === part.id}
              onMouseEnter={() => setHoveredId(part.id)}
              onMouseLeave={() => setHoveredId((prev) => (prev === part.id ? null : prev))}
              onFocus={() => setHoveredId(part.id)}
              onBlur={() => setHoveredId((prev) => (prev === part.id ? null : prev))}
              onClick={(e) => handlePartClick(e, part.id)}
            >
              <img
                src={part.image}
                alt={part.name}
                className="sk-exploded-part-img"
                loading={part.y < 50 ? 'eager' : 'lazy'}
                decoding="async"
                draggable={false}
              />
            </button>
          );
        })}

        {activePart && (
          <div
            className="sk-exploded-tooltip"
            role="status"
            aria-live="polite"
            style={getTooltipStyle(activePart)}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sk-exploded-tooltip-head">
              <span className="sk-exploded-tooltip-phase">
                <span className="sk-exploded-tooltip-dot" />
                {activePart.phase}
              </span>
              <button
                type="button"
                className="sk-exploded-tooltip-close"
                onClick={handleStageDismiss}
                aria-label="Dismiss component details"
              >
                <X size={12} />
              </button>
            </div>
            <div className="sk-exploded-tooltip-title">{activePart.name}</div>
            <div className="sk-exploded-tooltip-qty">Quantity: {activePart.quantity}</div>
            <p className="sk-exploded-tooltip-purpose">{activePart.purpose}</p>
          </div>
        )}
      </div>

      <div className="sk-exploded-hint">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <MousePointerClick size={12} />
          <span>Hover or tap any component to inspect</span>
        </span>
      </div>
    </div>
  );
}

export default memo(StarterKitExplodedView);
