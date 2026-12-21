import {fireEvent,render,screen} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {LocationWizard} from './LocationWizard'
const results=[{provider:'openstreetmap',providerId:'way/42',name:'Example venue',address:'Pune, India',latitude:18.5,longitude:73.8,attribution:'© OpenStreetMap contributors'}]
const footprint={provider:'openstreetmap',providerId:'way/42',coordinatesM:[[0,0],[100,0],[100,60],[0,60],[0,0]],polygonsM:[[[0,0],[100,0],[100,60],[0,60],[0,0]]],coordinatesLonLat:[[[73.8,18.5],[73.801,18.5],[73.801,18.501],[73.8,18.501],[73.8,18.5]]],lengthM:100,widthM:60,areaM2:6000,perimeterM:320,reliability:'approximate_open_map_geometry',sourceUrl:'https://www.openstreetmap.org/way/42',attribution:'© OpenStreetMap contributors'}
describe('LocationWizard',()=>{
 beforeEach(()=>vi.restoreAllMocks())
 it('requires venue selection and displays sourced editable geographic estimates',async()=>{
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(JSON.stringify(results))).mockResolvedValueOnce(new Response(JSON.stringify(footprint)))
  render(<MemoryRouter><LocationWizard/></MemoryRouter>)
  fireEvent.change(screen.getByLabelText(/venue, address, city or coordinates/i),{target:{value:'Example venue Pune'}})
  fireEvent.click(screen.getByRole('button',{name:/search/i}))
  fireEvent.click(await screen.findByRole('button',{name:/example venue/i}))
  fireEvent.click(screen.getByLabelText(/i confirm the selected venue/i))
  fireEvent.click(screen.getByRole('button',{name:/confirm venue and retrieve outline/i}))
  expect(await screen.findByText(/review and confirm dimensions/i)).toBeInTheDocument()
  expect(screen.getByLabelText('Length in meters')).toHaveValue(100)
  expect(screen.getByRole('application',{name:/interactive openstreetmap location/i})).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledTimes(2)
 })
 it('shows provider error without claiming search success',async()=>{
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({detail:'Provider is down'}),{status:502}))
  render(<MemoryRouter><LocationWizard/></MemoryRouter>)
  fireEvent.change(screen.getByLabelText(/venue, address, city or coordinates/i),{target:{value:'Some venue'}})
  fireEvent.click(screen.getByRole('button',{name:/search/i}))
  expect(await screen.findByRole('alert')).toHaveTextContent('Provider is down')
 })
 it('surfaces backend boundary validation errors after drawing a polygon',async()=>{
  vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(JSON.stringify(results))).mockResolvedValueOnce(new Response(JSON.stringify({detail:[{loc:['body','coordinatesLonLat'],msg:'The boundary crosses itself. Redraw corners in order.',type:'value_error'}]}),{status:422}))
  render(<MemoryRouter><LocationWizard/></MemoryRouter>)
  fireEvent.change(screen.getByLabelText(/venue, address, city or coordinates/i),{target:{value:'Example venue Pune'}})
  fireEvent.click(screen.getByRole('button',{name:/search/i}))
  fireEvent.click(await screen.findByRole('button',{name:/example venue/i}))
  fireEvent.click(screen.getByLabelText(/i confirm the selected venue/i))
  fireEvent.click(screen.getByRole('button',{name:/draw\/edit boundary/i}))
  const map=screen.getByRole('application')
  vi.spyOn(map,'getBoundingClientRect').mockReturnValue({x:0,y:0,left:0,top:0,right:640,bottom:360,width:640,height:360,toJSON:()=>({})})
  fireEvent.pointerDown(map,{clientX:240,clientY:140});fireEvent.pointerDown(map,{clientX:360,clientY:140});fireEvent.pointerDown(map,{clientX:300,clientY:220})
  fireEvent.click(screen.getByRole('button',{name:/close and measure outline/i}))
  expect(await screen.findByRole('alert')).toHaveTextContent('The boundary crosses itself. Redraw corners in order.')
 })
})
