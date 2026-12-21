import {afterEach,describe,expect,it,vi} from 'vitest'
import {measureDrawnFootprint} from './locationApi'

describe('manual footprint request',()=>{
 afterEach(()=>vi.restoreAllMocks())
 it('sends lon-lat rings with duplicate consecutive and closing points removed',async()=>{
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({provider:'user_drawn'})))
  await measureDrawnFootprint([[[73.8,18.5],[73.8,18.5],[73.801,18.5],[73.801,18.501],[73.8,18.5]]])
  const [,init]=fetchMock.mock.calls[0]
  expect(JSON.parse(String(init?.body))).toEqual({coordinatesLonLat:[[[73.8,18.5],[73.801,18.5],[73.801,18.501]]]})
 })
 it('shows FastAPI validation messages from a 422 detail array',async()=>{
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({detail:[{loc:['body','coordinatesLonLat',0],msg:'Draw at least three distinct boundary corners.',type:'value_error'}]}),{status:422}))
  await expect(measureDrawnFootprint([[[73.8,18.5],[73.801,18.5],[73.801,18.501]]])).rejects.toThrow('Draw at least three distinct boundary corners.')
 })
})
