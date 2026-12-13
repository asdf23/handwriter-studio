import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, type ViewProps } from 'react-native';
import type { Capture } from '../../src/core/types';
import type { LibraryRecords } from '../../src/core/library';

type BooxDeviceModule = {
  getDeviceInfo(): { isBoox: boolean; model: string };
  loadLibrary(): Promise<LibraryRecords>;
  saveProject(id: string, data: string, handledIds: string[], selected: boolean): Promise<void>;
  selectProject(id: string): Promise<void>;
  readExportSnapshot(id: string, revision: number): Promise<string>;
  saveAlphabetFile(filename: string, contents: string): Promise<boolean>;
};
export type PenViewProps = ViewProps & {
  scene: string; retryCount: number;
  onStroke(event: { nativeEvent: Capture }): void;
  onPenActivity(event: { nativeEvent: { active: boolean } }): void;
  onSelect(event: { nativeEvent: { areaId: string } }): void;
  onPenStatus(event: { nativeEvent: { message: string; isError: boolean } }): void;
};
export const booxDevice = Platform.OS === 'android' ? requireOptionalNativeModule<BooxDeviceModule>('BooxDevice') : null;
export const BooxPenView = booxDevice ? requireNativeView<PenViewProps>('BooxDevice') : null;
