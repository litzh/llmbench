import { useBrowserHost } from 'web-harness/ui/browser'
import { HarnessShell } from '@llmbench/workbench-ui/HarnessShell'
import { useExperiments } from '@llmbench/workbench-ui/experiments'
import { benchUrl } from '../../lib/data'
import type { Library } from '../../lib/local'
import BackupPanel from './BackupPanel'

function benchmarkLink(source = '') {
  if (source.startsWith('mrbench-structures/'))
    return benchUrl('mrbench') + '?case=' + source.split('/').at(-1)?.toUpperCase()
  const mr = /^(mrbench(?:-hard)?)\/[a-z0-9-]+\/([a-f0-9]{20})$/.exec(source)
  if (mr) return benchUrl('mrbench') + '?bank=1&case=' + mr[2]
  const bb = /^blackbox\/(\d{3,})-/.exec(source)
  if (bb) return benchUrl('blackbox') + '?case=' + String(Number(bb[1])).padStart(2, '0')
}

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
