export type Point = { x: number; y: number; pressure: number; time: number };
export type Stroke = {
  id: string; sequence: number; tool: 'pen'; points: Point[];
  penDown: number; penUp: number;
};
export type Rect = { x: number; y: number; width: number; height: number };
export type Paper = {
  cellWidth: number; cellHeight: number; promptSize: number; gap: number;
  guides: { top: number; middle: number; baseline: number };
  arrangement: 'row' | 'column'; axis: 'vertical' | 'horizontal'; direction: 'ltr' | 'rtl';
};
export type LanguageProfile = {
  id: 'en' | 'ja'; version: number; name: string; characters: string[]; paper: Paper;
};
export type ValidatorSettings = {
  boundaryTolerance: number; tinyLength: number; shapeDistance: number;
  directionCosine: number; resampleCount: number; minLengthRatio: number; maxLengthRatio: number; placementDistance: number;
};
export type Validation = {
  version: string; settings: ValidatorSettings; passed: boolean;
  reason: string | null; code: string | null; checkedAt: string;
};
export type Sample = {
  id: string; areaId: string; character: string; index: number; visitOrder: number | null;
  state: 'unused' | 'draft' | 'accepted' | 'invalid'; strokes: Stroke[];
  referenceId: string | null; validation: Validation | null;
};
export type CharacterGroup = { id: string; character: string; referenceId: string | null; samples: Sample[] };
export type Project = {
  schemaVersion: 1; id: string; writer: string; createdAt: string; updatedAt: string;
  profile: LanguageProfile; groups: CharacterGroup[]; activeSampleId: string | null;
  invalidSampleId: string | null; manuscriptOffset: number; nextVisitOrder: number;
  nextStrokeSequence: number; revision: number; inputEpoch?: number;
  validator: { version: string; settings: ValidatorSettings };
};
export type Capture = {
  id: string; projectId: string; areaId: string; revision: number; inputEpoch?: number;
  tool: string; points: Point[];
};
export type Library = { projects: Project[]; selectedId: string | null; pending: Capture[] };
export type Area = Rect & { id: string; sampleId: string; groupIndex: number; sampleIndex: number; character: string };
export type Layout = {
  width: number; height: number; scale: number; offset: number; visibleGroups: number;
  maxOffset: number; areas: Area[]; prompts: { character: string; x: number; y: number; accepted: number }[];
};
