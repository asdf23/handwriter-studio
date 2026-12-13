import type { Scene } from '../core/scene';
import type { Capture } from '../core/types';
export type ManuscriptProps = {
  scene: Scene & { acknowledgedStrokeId: string | null; processedStrokeId: string | null };
  retryCount: number;
  onStroke(capture: Capture): void;
  onSelect(areaId: string): void;
  onActivity(active: boolean): void;
  onStatus(status: { message: string; isError: boolean }): void;
};
