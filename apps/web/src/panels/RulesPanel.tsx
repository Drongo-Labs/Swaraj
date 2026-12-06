import type { ProjectRecord } from "../api.js";
import { ProjectsView } from "../ProjectsView.js";

type Props = {
  project: ProjectRecord;
  onDirtyChange: (dirty: boolean) => void;
};

export function RulesPanel({ project, onDirtyChange }: Props) {
  return <ProjectsView apiOk canCreateProject={false} project={project} onDirtyChange={onDirtyChange} />;
}
