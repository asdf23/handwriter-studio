import { applyCapture } from './project';
import type { Library, Project } from './types';

export interface ProjectRepository {
  load(): Promise<Library>;
  save(project: Project, handledIds: string[], selected: boolean): Promise<void>;
}
export type LibraryRecords = { projects: string[]; pending: string[]; selectedId: string | null };
export function parseLibrary(text: string): Library {
  return validateLibrary(JSON.parse(text) as Library);
}
// Native storage returns each original JSON record directly, avoiding a second
// library-sized string and a native object for every captured point.
export function parseLibraryRecords(value: LibraryRecords): Library {
  if (!value || !Array.isArray(value.projects) || !Array.isArray(value.pending) ||
    ![...value.projects,...value.pending].every(record=>typeof record==='string')) {
    throw new Error('The saved project library could not be read.');
  }
  return validateLibrary({ projects: value.projects.map(record=>JSON.parse(record)),
    pending: value.pending.map(record=>JSON.parse(record)), selectedId: value.selectedId });
}
function validateLibrary(value: Library): Library {
  if (!value || !Array.isArray(value.projects) || !Array.isArray(value.pending) || !(value.selectedId === null || typeof value.selectedId === 'string')) throw new Error('The saved project library could not be read.');
  for (const p of value.projects) {
    if (p.schemaVersion !== 1 || typeof p.id !== 'string' || !p.profile?.paper || !Array.isArray(p.groups) || !p.validator?.settings || p.groups.some(g=>g.samples.length!==5)) {
      throw new Error('A saved alphabet uses an unsupported format. Its data has been kept.');
    }
  }
  return value;
}
export async function loadAndRecover(store: ProjectRepository): Promise<Library> {
  const library=await store.load();
  // A snapshot and its native inbox acknowledgements commit atomically.
  for (const capture of library.pending) {
    const i=library.projects.findIndex(p=>p.id===capture.projectId);
    if (i<0) throw new Error('A recovered stroke has no matching alphabet. Its data has been kept.');
    const project=applyCapture(library.projects[i]!,capture);
    await store.save(project,[capture.id],false);
    library.projects[i]=project;
  }
  return { ...library,pending:[] };
}
