import { buildModel } from './core/geometry';
import type { Project } from './core/alphabet';

self.onmessage = (event: MessageEvent<Project>) => {
  const project = event.data;
  for (const group of project.groups) {
    try {
      self.postMessage({ character: group.character, result: buildModel(group, project.profile.paper, project.validator.settings) });
    } catch (error) {
      self.postMessage({ character: group.character, result: { error: error instanceof Error ? error.message : 'Unable to process this group.' } });
    }
  }
};
