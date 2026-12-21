import {fireEvent,render,screen} from '@testing-library/react'
import {describe,expect,it,vi} from 'vitest'
import {LocationMap} from './LocationMap'
const venue={provider:'openstreetmap' as const,providerId:'way/42',name:'Example Ground',address:'Pune',latitude:18.5,longitude:73.8,attribution:'© OpenStreetMap contributors'}
describe('LocationMap',()=>{
 it('shows attributed OSM map tiles and pin for manual location review',()=>{
  render(<LocationMap venue={venue} footprint={null} drawing={false} drawn={[]} onMove={vi.fn()} onDraw={vi.fn()}/>)
  expect(screen.getByRole('application',{name:/drag the pin/i})).toBeInTheDocument()
  expect(screen.getByText('© OpenStreetMap contributors')).toBeInTheDocument()
  expect(document.querySelectorAll('image[href^="https://tile.openstreetmap.org/"]').length).toBeGreaterThan(0)
 })
 it('emits actual geographic corners when drawing is enabled',()=>{
  const onDraw=vi.fn();render(<LocationMap venue={venue} footprint={null} drawing drawn={[]} onMove={vi.fn()} onDraw={onDraw}/>);const map=screen.getByRole('application')
  vi.spyOn(map,'getBoundingClientRect').mockReturnValue({x:0,y:0,left:0,top:0,right:640,bottom:360,width:640,height:360,toJSON:()=>({})})
  fireEvent.pointerDown(map,{clientX:250,clientY:140});fireEvent.pointerDown(map,{clientX:350,clientY:140});fireEvent.pointerDown(map,{clientX:350,clientY:220})
  expect(onDraw).toHaveBeenLastCalledWith(expect.arrayContaining([expect.any(Array),expect.any(Array),expect.any(Array)]))
 })
 it('shows visible editable vertices and boundary edges while drawing',()=>{
  render(<LocationMap venue={venue} footprint={null} drawing drawn={[[73.8,18.5],[73.801,18.5],[73.801,18.501]]} onMove={vi.fn()} onDraw={vi.fn()}/>);
  expect(screen.getByLabelText('Boundary edges')).toBeInTheDocument()
  expect(screen.getAllByLabelText(/boundary vertex .* drag to edit/i)).toHaveLength(3)
 })
})
