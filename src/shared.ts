import type { NativeDocument } from './native';

export type SharedData = { document: NativeDocument | null; name: string; original: string; draft: string; kind: 'file' | 'new' | 'example' };
export type SharedSnapshot = { id: string; version: number; epoch: number; editor: string | null; pending: string | null; members: string[]; data: SharedData };
