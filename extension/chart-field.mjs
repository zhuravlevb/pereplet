import { html, t, btn, ib, options, nothing } from './ui.mjs'
import { explain } from './i18n.mjs'
import { chartLabels } from './compare-fields.mjs'
import { chartColors } from './post.mjs'
import { live } from 'lit-html/directives/live.js'
import { readTable } from './form-values.mjs'

const pageSize = 10
const coordinate = (i, j) => String.fromCharCode(65 + j) + (i + 1)

export function chartField(block) {
  let chart = block.chart_type || 'bar'
  let legend = block.legend || 'bottom'
  const colors = (block.colors || chartColors).slice()
  let grid = block.columns
    ? [block.columns.slice(), ...block.rows.map((row) => row.slice())]
    : [
        ['', ''],
        ['', ''],
        ['', ''],
      ]
  let first = 1,
    error = '',
    editingPalette = !!block.colors
  function read() {
    const [columns, ...rows] = grid
    if (grid.some((row) => row.some((value) => !value.trim()))) throw Error('chartEmpty')
    if (rows.some((row) => row.slice(1).some((value) => !/^[+-]?\d+(?:[.,]\d+)?$/.test(value))))
      throw Error('chartNumber')
    if (
      ['pie', 'donut'].includes(chart) &&
      (columns.length !== 2 ||
        rows.some((row) => Number(row[1].replace(',', '.')) < 0) ||
        !rows.some((row) => Number(row[1].replace(',', '.')) > 0))
    )
      throw Error('chartShares')
    return {
      chart_type: chart,
      columns,
      rows,
      ...(block.legend || legend !== 'bottom' ? { legend } : {}),
      ...(editingPalette ? { colors } : {}),
    }
  }
  function view(draw) {
    const total = grid.length - 1,
      cols = grid[0].length
    const notify = (message = '') => {
      error = message
      draw()
    }
    const addRow = () => {
      grid.push(Array(cols).fill(''))
      first = 1 + Math.floor(total / pageSize) * pageSize
      notify()
    }
    const addColumn = () => {
      grid.forEach((r) => r.push(''))
      notify()
      const box = document.querySelector('dialog .table-editor')
      if (box) box.scrollLeft = box.scrollWidth
    }
    const page = (i) => {
      first = i
      notify()
    }
    const load = (el) => {
      try {
        const data = readTable(el.value)
        grid = data
        first = 1
        el.value = ''
        el.closest('details').open = false
        notify()
      } catch (err) {
        notify(explain(err))
      }
    }
    const cell = (value, i, j) => html`<input
      .value=${live(value)} maxlength=${i === 0 ? 100 : j === 0 ? 120 : 32} aria-label=${coordinate(i, j)}
      inputmode=${i && j ? 'decimal' : 'text'} placeholder=${!i ? (j ? t('Значение', 'Value') : t('Группа', 'Category')) : !j ? t('Название', 'Label') : '0'}
      @input=${(e) => {
        grid[i][j] = e.target.value
      }} >`
    return html`<div class="stack chart-form">
      <div class="field"><span>${t('Диаграмма', 'Chart')}</span>
        ${options(
          Object.entries(chartLabels()),
          chart,
          (v) => {
            chart = v
            draw()
          },
          t('Вид диаграммы', 'Chart type'),
          'wide',
        )}
        ${['pie', 'donut'].includes(chart) ? html`<small>${t('Для долей оставьте две колонки. В первой укажите названия, во второй — значения.', 'For shares, use two columns. Enter labels in the first and values in the second.')}</small>` : nothing}
      </div>
      <details class="paste-table">
        <summary>${t('Вставить таблицу', 'Paste a table')}</summary>
        <div class="field">
          <small>${t('Скопируйте ячейки вместе с заголовками или вставьте CSV. Данные в форме заменятся.', 'Copy the cells including column names or paste CSV. This replaces the data in the form.')}</small>
          <textarea rows="4" name="paste" maxlength="1048576" aria-label=${t('Таблица', 'Table')} placeholder=${t('День;Посетители\nСуббота;128\nВоскресенье;105', 'Day,Visitors\nSaturday,128\nSunday,105')}></textarea>
          ${btn('check', t('Заполнить ячейки', 'Fill cells'), (e) => load(e.currentTarget.form.elements.paste), 'flat')}
          ${error ? html`<span role="alert" class="warning">${error}</span>` : nothing}
        </div>
      </details>
      <div class="table-editor">
        <table aria-label=${t('Данные диаграммы', 'Chart data')}>
          <thead>
            <tr><td></td>${grid[0].map(
              (val, j) => html`<th scope="col">
              <div class="row">${String.fromCharCode(65 + j)}${
                j && cols > 2
                  ? ib('x', t('Удалить столбец ', 'Remove column ') + String.fromCharCode(65 + j), () => {
                      grid.forEach((r) => r.splice(j, 1))
                      notify()
                    })
                  : nothing
              }</div>
            </th>`,
            )}</tr>
            <tr><td></td>${grid[0].map((val, j) => html`<th scope="col">${cell(val, 0, j)}</th>`)}</tr>
          </thead>
          <tbody>${grid.slice(first, first + pageSize).map(
            (row, idx) => html`<tr>
            <th scope="row" aria-label=${t('Строка ', 'Row ') + (first + idx)}>${ib(
              'x',
              t('Удалить строку ', 'Remove row ') + (first + idx),
              () => {
                grid.splice(first + idx, 1)
                if (grid.length <= first) first = Math.max(1, first - pageSize)
                notify()
              },
              '',
              total <= 2,
            )}</th>
            ${row.map((value, j) => html`<td>${cell(value, first + idx, j)}</td>`)}
          </tr>`,
          )}</tbody>
        </table>
      </div>
      ${
        total > pageSize
          ? html`<div class="row">
        ${ib('arrow-left', t('Предыдущие строки', 'Previous rows'), () => page(first - pageSize), '', first <= 1)}
        <span>${first}–${Math.min(first + pageSize - 1, total)} / ${total}</span>
        ${ib('arrow-right', t('Следующие строки', 'Next rows'), () => page(first + pageSize), '', first + pageSize > total)}
      </div>`
          : nothing
      }
      <div class="row wrap">
        ${btn('plus', t('Строка', 'Row'), addRow, 'flat small', total >= 1000)}
        ${btn('plus', t('Столбец', 'Column'), addColumn, 'flat small', cols >= 24)}
      </div>
      <div class="field"><span>${t('Где показать легенду', 'Legend position')}</span>
        ${options(
          [
            ['bottom', t('Снизу', 'Bottom')],
            ['top', t('Сверху', 'Top')],
            ['left', t('Слева', 'Left')],
            ['right', t('Справа', 'Right')],
          ],
          legend,
          (v) => {
            legend = v
          },
          t('Легенда', 'Legend'),
          'wide',
        )}
      </div>
      <div class="field"><span>${t('Цвета диаграммы', 'Chart colors')}</span>
        <div class="row wrap palette">
          ${colors.map(
            (color, i) =>
              html`<input type="color" .value=${color} aria-label=${t('Цвет ', 'Color ') + (i + 1)} @input=${(
                e,
              ) => {
                colors[i] = e.target.value
                editingPalette = true
              }}>`,
          )}
          ${ib(
            'plus',
            t('Добавить цвет', 'Add color'),
            () => {
              colors.push(chartColors[colors.length % 3])
              editingPalette = true
              draw()
            },
            'flat',
            colors.length >= 30,
          )}
          ${ib(
            'minus',
            t('Убрать последний цвет', 'Remove last color'),
            () => {
              colors.pop()
              editingPalette = true
              draw()
            },
            'flat',
            colors.length <= 1,
          )}
        </div>
      </div>
    </div>`
  }
  return { view, read }
}
