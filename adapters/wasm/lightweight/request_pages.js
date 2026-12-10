'use strict'

const REQUEST_BYTES = 32
const REQUEST_PAGE_ROWS = 128, MAXIMUM_REQUEST_PAGES = 8

function readRequestRow(view, at, row = {id: [0, 0, 0]}) {
  const flags = view.getUint32(at + 24, true)
  row.kind = view.getUint32(at, true)
  row.level = view.getUint32(at + 4, true)
  row.id[0] = view.getInt32(at + 8, true)
  row.id[1] = view.getInt32(at + 12, true)
  row.id[2] = view.getInt32(at + 16, true)
  row.priority = view.getFloat32(at + 20, true)
  row.inputPresent = Boolean(flags & 1)
  row.ready = Boolean(flags & 2)
  row.failed = Boolean(flags & 4)
  row.status = view.getUint32(at + 28, true)
  return row
}

function unpackRequestPages(pages) {
  if (!Array.isArray(pages) || pages.length > MAXIMUM_REQUEST_PAGES ||
      pages.some(page => !(page instanceof Uint8Array) || !page.length ||
        page.length % REQUEST_BYTES || page.length > REQUEST_PAGE_ROWS * REQUEST_BYTES))
    throw Error('Invalid numeric request page transfer')
  if (!pages.length) return pages
  return {
    // Rows already available in the core need no retained JavaScript object.
    // Copy the row and its identifier before keeping them beyond a callback.
    visitBorrowedRows(visit) {
      const row = {id: [0, 0, 0]}
      for (const page of pages) {
        const view = new DataView(page.buffer, page.byteOffset, page.byteLength)
        for (let at = 0; at < page.byteLength; at += REQUEST_BYTES) visit(readRequestRow(view, at, row))
      }
    },
    *[Symbol.iterator]() {
      for (const page of pages) {
        const view = new DataView(page.buffer, page.byteOffset, page.byteLength)
        for (let at = 0; at < page.byteLength; at += REQUEST_BYTES) yield readRequestRow(view, at)
      }
    }
  }
}

module.exports = {REQUEST_BYTES, REQUEST_PAGE_ROWS, MAXIMUM_REQUEST_PAGES, readRequestRow, unpackRequestPages}
