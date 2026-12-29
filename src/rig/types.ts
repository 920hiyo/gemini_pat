import type { PetMood } from '../types/pet';

export interface RigBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RigPartDef {
  id: string;
  zIndex: number;
  bounds: RigBounds;
  pivot: [number, number];
  overlay: boolean;
  parent: string;
}

export interface RigManifest {
  schema: string;
  modelName: string;
  version: string;
  canvasWidth: number;
  canvasHeight: number;
  headPivot: [number, number];
  neckPivot: [number, number];
  eyeRCenter: [number, number];
  eyeLCenter: [number, number];
  mouthCenter: [number, number];
  parts: RigPartDef[];
}

export interface RigControlInput {
  /** 目标视线 X（-1 画面最左 ~ +1 画面最右） */
  gazeX: number;
  /** 目标视线 Y（-1 画面下方 ~ +1 画面上方） */
  gazeY: number;
  mood: PetMood;
  isDragging: boolean;
  isThinking: boolean;
  isTalking: boolean;
  isPatting: boolean;
  floatEnabled: boolean;
  eyeFollowEnabled: boolean;
}
