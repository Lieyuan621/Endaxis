import { PROJECT_FPS } from '../../core/project/schema';

export function formatTimelineFrame(frame: number): string {
  const magnitude = Math.abs(frame);
  const seconds = Math.floor(magnitude / PROJECT_FPS);
  return `${frame < 0 ? '-' : ''}${seconds}s${magnitude % PROJECT_FPS}f`;
}
