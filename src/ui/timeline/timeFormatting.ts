import { PROJECT_FPS } from '../../core/project/schema';

export function formatTimelineFrame(frame: number): string {
  const magnitude = Math.abs(frame);
  const seconds = Math.floor(magnitude / PROJECT_FPS);
  return `${frame < 0 ? '-' : ''}${seconds}s${magnitude % PROJECT_FPS}f`;
}

export function formatFrameSeconds(
  frames: number,
  style: 'detail' | 'compact' | 'fixed' = 'detail',
): string {
  const seconds = (frames / PROJECT_FPS).toFixed(2);
  if (style === 'compact') return `${Number(seconds)}s`;
  return `${style === 'fixed' ? seconds : seconds.replace(/\.00$/, '')}s`;
}
