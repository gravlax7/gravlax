import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Bitrate } from '@shared/types'
import { trackerEncoding } from '@shared/upload/encodings'
import { DEFAULT_TRANSCODE_TEMPLATE, renderTranscodeDescription } from '@shared/upload/releaseDescription'
import { automaticToolResolver, type ToolResolver } from '@main/core/tools/binaries'
import { discoverFLACFiles } from '@main/core/tools/flacFiles'
import { readFLACStreamInfo } from '@main/core/tools/flacLayout'
import { SKIP_EXTENSIONS } from './audioInfo'
import { copyExtraFiles } from './extras'
import { buildMp3OutputPath } from './naming'
import { inspectOutputFolder } from './outputFolder'
import { processFiles, type ProcessProgress } from './processFiles'
import {
  type FlacPicture,
  mp3OutputMatchesSource,
  readFlacPictures,
  readPreparedFlacTags,
  writeMp3Tags
} from './tags'

export const LAME_COMMAND_MAP: Record<Bitrate, string[]> = {
  V0: ['-V', '0', '--vbr-new'],
  '320': ['-h', '-b', '320']
}

interface TranscodeItem {
  src: string
  dst: string
  relativePath: string
  channels: number
  tags: Record<string, string[]>
  pictures: FlacPicture[]
}

export interface TranscodeFolderResult {
  outputPath: string
}

export async function transcodeFolder(
  path: string,
  bitrate: Bitrate,
  options: {
    outputFolderName?: string
    essentialOnly?: boolean
    concurrency?: number
    signal?: AbortSignal
    onProgress?: (progress: ProcessProgress) => void
    tools?: ToolResolver
  } = {}
): Promise<TranscodeFolderResult> {
  const newPath = options.outputFolderName
    ? join(dirname(path), options.outputFolderName)
    : buildMp3OutputPath(path, bitrate)
  const items = await collectTranscodeItems(path, newPath)

  const outputState = await inspectOutputFolder(
    newPath,
    items.map((item) => item.dst),
    '.mp3'
  )
  if (outputState !== 'missing') {
    if (outputState === 'complete' && (await mp3FolderMatchesSource(items))) {
      return { outputPath: newPath }
    }
    await rm(newPath, { recursive: true, force: true })
  }

  await mkdir(newPath, { recursive: true })
  await copyExtraFiles(path, newPath, {
    essentialOnly: options.essentialOnly,
    skipFlac: true,
    skipExtensions: SKIP_EXTENSIONS
  })

  await processFiles(
    items,
    options.concurrency ?? 3,
    async (item) => {
      options.signal?.throwIfAborted()
      if (item.channels > 2) {
        throw new Error(`${item.src} has ${item.channels} channels. Cannot convert to MP3.`)
      }
      await flacToMp3(
        bitrate,
        item.src,
        item.dst,
        options.signal,
        options.tools ?? automaticToolResolver
      )
      writeMp3Tags(item.dst, item.tags, item.pictures)
    },
    options.onProgress,
    (item) => item.relativePath
  )

  return { outputPath: newPath }
}

export function generateTranscodeDescription(
  bitrate: Bitrate,
  version: string,
  template: string = DEFAULT_TRANSCODE_TEMPLATE,
  options?: { includeFooter?: boolean }
): string {
  const lameCommand = LAME_COMMAND_MAP[bitrate].join(' ')
  return renderTranscodeDescription(
    template,
    {
      format: 'MP3',
      encoding: trackerEncoding(bitrate),
      bitrate,
      transcodeProcess: `[code]flac -Vdsc -- input.flac | lame -S ${lameCommand} --ignore-tag-errors - output.mp3[/code]`,
      version
    },
    options
  )
}

async function collectTranscodeItems(path: string, newPath: string): Promise<TranscodeItem[]> {
  const files = await discoverFLACFiles(path)
  const items: TranscodeItem[] = []
  for (const file of files) {
    const stream = await readFLACStreamInfo(file.absolutePath)
    const { tags, hasTags } = await readPreparedFlacTags(file.absolutePath)
    if (!hasTags) {
      throw new Error(`FLAC file has no tags: ${file.absolutePath}`)
    }
    const pictures = await readFlacPictures(file.absolutePath)
    const relMp3 = file.relativePath.replace(/\.flac$/i, '.mp3')
    items.push({
      src: file.absolutePath,
      dst: join(newPath, relMp3),
      relativePath: file.relativePath,
      channels: stream.channels,
      tags,
      pictures
    })
  }
  return items
}

async function flacToMp3(
  bitrate: Bitrate,
  flacPath: string,
  mp3Path: string,
  signal: AbortSignal | undefined,
  tools: ToolResolver
): Promise<void> {
  const mp3Dir = dirname(mp3Path)
  await mkdir(mp3Dir, { recursive: true })

  const { flacExecutable, lameExecutable } = await resolveMp3Executables(tools)
  // Windows lame builds use ANSI argv/fopen; a temp file keeps output seekable for VBR headers.
  const tempName = `.gravlax-lame-${randomUUID()}.mp3`
  const tempPath = join(mp3Dir, tempName)

  try {
    await new Promise<void>((resolve, reject) => {
      const flac = spawn(flacExecutable, ['-Vdsc', '-o', '-', flacPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
        signal,
        windowsHide: true
      })
      const lame = spawn(
        lameExecutable,
        [...LAME_COMMAND_MAP[bitrate], '--quiet', '--add-id3v2', '--ignore-tag-errors', '-', tempName],
        { stdio: ['pipe', 'ignore', 'pipe'], cwd: mp3Dir, signal, windowsHide: true }
      )

      let flacErr = ''
      let lameErr = ''
      flac.stderr.on('data', (chunk: Buffer) => {
        flacErr += chunk.toString('utf8')
      })
      lame.stderr.on('data', (chunk: Buffer) => {
        lameErr += chunk.toString('utf8')
      })

      lame.stdin.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EPIPE') return
        flac.kill()
        reject(err)
      })
      flac.stdout.pipe(lame.stdin)

      flac.on('error', reject)
      lame.on('error', (err) => {
        flac.kill()
        reject(err)
      })

      let flacCode: number | null = null
      let lameCode: number | null = null
      const maybeDone = (): void => {
        if (flacCode === null || lameCode === null) return
        if (flacCode !== 0) {
          reject(new Error(flacErr.trim() || `FLAC decoding failed with code ${flacCode}`))
          return
        }
        if (lameCode !== 0) {
          reject(new Error(lameErr.trim() || 'LAME encoding failed'))
          return
        }
        resolve()
      }

      flac.on('close', (code) => {
        flacCode = code ?? 1
        if (!lame.stdin.destroyed) lame.stdin.end()
        maybeDone()
      })
      lame.on('close', (code) => {
        lameCode = code ?? 1
        maybeDone()
      })
    })
    await rename(tempPath, mp3Path)
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw err
  }
}

export async function resolveMp3Executables(
  tools: ToolResolver
): Promise<{ flacExecutable: string; lameExecutable: string }> {
  const [flacExecutable, lameExecutable] = await Promise.all([
    tools.require('flac'),
    tools.require('lame')
  ])
  return { flacExecutable, lameExecutable }
}

async function mp3FolderMatchesSource(items: readonly TranscodeItem[]): Promise<boolean> {
  for (const item of items) {
    if (!(await mp3OutputMatchesSource(item.dst, item.tags, item.pictures))) return false
  }
  return true
}
