import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { extractPdfText } from './pdfText'

function pdf(text?: string): Buffer {
  const stream = text ? `BT /F1 16 Tf 40 200 Td (${text}) Tj ET` : ''
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}

it('extracts actual PDF text through the native ESM loader and does not invent text for blank pages', async () => {
  // Vitest's VM does not provide import() callbacks to Function. Run the actual
  // CommonJS-transpiled source in Node, matching the Electron main-process build.
  const script = `const fs=require('node:fs'), ts=require('typescript');
    require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
    const {extractTextFromBytes}=require('./electron/files/extractText.ts');
    Promise.all(${JSON.stringify([pdf('Original dialogue 123').toString('base64'), pdf().toString('base64')])}.map(base64=>extractTextFromBytes(Buffer.from(base64,'base64'),'application/pdf','script.pdf',{maxChars:null,pdf:true}))).then(results=>console.log('RESULT='+JSON.stringify(results))).catch(error=>{console.error(error);process.exitCode=1});`
  const output = execFileSync(process.execPath, ['-e', script], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 20000 })
  const results = JSON.parse(output.split('\n').find(line => line.startsWith('RESULT='))!.slice(7))
  expect(results[0]).toContain('Original dialogue 123')
  expect(results[1]).toBe('')
})
it('rejects an already-cancelled PDF task', async () => {
  const controller = new AbortController(); controller.abort(new Error('cancelled'))
  await expect(extractPdfText(pdf('hello'), controller.signal)).rejects.toThrow('cancelled')
})
