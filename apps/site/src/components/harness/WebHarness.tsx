import { useBrowserHost } from 'web-harness/ui/browser'
import { HarnessShell } from '@llmbench/workbench-ui/HarnessShell'
import { useExperiments } from '@llmbench/workbench-ui/experiments'
import { benchmarkLink } from '../../lib/questionLinks'
import type { Library } from '../../lib/local'
import BackupPanel from './BackupPanel'

export default function WebHarness({ lib }: { lib: Library }) {
  const host = useBrowserHost()
  const experiments = useExperiments()
  return (
    <HarnessShell
      host={host}
      experiments={{ ...experiments, benchmarkLink }}
      backup={(onImport) => (
        <BackupPanel
          lib={lib}
          store={host.sessions}
          experiments={experiments}
          onImport={onImport}
        />
      )}
    />
  )
}
