import { Platform } from 'react-native';
import { booxDevice } from '../../modules/boox-device';
import { parseLibrary, parseLibraryRecords, type ProjectRepository } from '../core/library';
import type { Library, Project } from '../core/types';
export { loadAndRecover } from '../core/library';

const key = 'handwriter.library.v1';
function readWeb(): Library {
  const saved = localStorage.getItem(key);
  return saved ? parseLibrary(saved) : { projects: [], pending: [], selectedId: null };
}
export const repository: ProjectRepository = {
  async load() {
    if (booxDevice) return parseLibraryRecords(await booxDevice.loadLibrary());
    if (Platform.OS === 'web') return readWeb();
    throw new Error('Install the Android development build to load the BOOX module. Expo Go cannot capture handwriting.');
  },
  async save(project, handledIds, selected) {
    if (booxDevice) return booxDevice.saveProject(project.id,JSON.stringify(project),handledIds,selected);
    if (Platform.OS !== 'web') throw new Error('The native project store is unavailable.');
    const library=readWeb(), index=library.projects.findIndex(p=>p.id===project.id);
    if (index<0) library.projects.push(project); else library.projects[index]=project;
    if (selected) library.selectedId=project.id;
    library.pending=library.pending.filter(s=>!handledIds.includes(s.id));
    localStorage.setItem(key,JSON.stringify(library));
  },
};

// Read the persisted source, not the possibly newer React state. Android also
// checks the durable inbox on the store's ordered executor before returning it.
export async function readExportSnapshot(id: string, revision: number): Promise<Project> {
  if (booxDevice) return JSON.parse(await booxDevice.readExportSnapshot(id,revision)) as Project;
  if (Platform.OS!=='web') throw new Error('The native project store is unavailable.');
  const library=readWeb();
  if (library.pending.length) throw new Error('Wait for recovered strokes to finish saving before exporting.');
  const project=library.projects.find(p=>p.id===id);
  if (!project || project.revision!==revision) throw new Error('The saved alphabet changed. Wait for saving to finish and try again.');
  return project;
}
