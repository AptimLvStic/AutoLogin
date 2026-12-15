import qrcode from 'qrcode-generator'

export const OTP_QR_QUIET_ZONE = 4

const utf8Encoder = new TextEncoder()
qrcode.stringToBytes = (text) => Array.from(utf8Encoder.encode(text))

export interface OtpQrMatrix {
  size: number
  modules: boolean[][]
  path: string
}

/**
 * 在本机生成 TOTP 导入二维码矩阵，不依赖任何在线服务。
 * 使用 UTF-8 编码避免中文发行方或账号标签被截断。
 */
export function buildOtpQrMatrix(value: string): OtpQrMatrix {
  const code = qrcode(0, 'M')
  code.addData(value, 'Byte')
  code.make()

  const size = code.getModuleCount()
  const modules: boolean[][] = []
  let path = ''

  for (let row = 0; row < size; row += 1) {
    const cells: boolean[] = []
    for (let col = 0; col < size; col += 1) {
      cells.push(code.isDark(row, col))
    }
    modules.push(cells)

    let col = 0
    while (col < size) {
      while (col < size && !cells[col]) col += 1
      if (col >= size) break
      const start = col
      while (col < size && cells[col]) col += 1
      const runLength = col - start
      path += `M${start} ${row}h${runLength}v1h-${runLength}z`
    }
  }

  return { size, modules, path }
}
