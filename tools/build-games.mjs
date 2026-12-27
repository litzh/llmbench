// The pinned GitHub archives own their compilers and runtime assets.
import { ensureBuilt as blackbox } from 'blackbox/build'
import { ensureBuilt as poker } from 'poker-rogue-engine/build'
import { ensureBuilt as rotation } from 'rotation/build'
import { ensureBuilt as strudelEar } from 'strudel-ear/build'
import { ensureBuilt as switchGame } from 'switch/build'

blackbox()
poker()
rotation()
strudelEar()
switchGame()
