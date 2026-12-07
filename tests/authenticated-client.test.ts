import { describe,it,expect,vi } from 'vitest';
import { createApiClient } from '@movie/api-client';

describe('P5 shared authenticated HTTP client',()=>{
 it('gets a fresh token for each request and preserves idempotency keys without automatic mutation retries',async()=>{
  const getToken=vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
  const fetcher=vi.fn().mockImplementation(async()=>Response.json({success:true}));
  const client=createApiClient('https://api.example.test',{getToken,fetcher});
  await client.createBooking('show-one',['A1'],'request-one');
  await client.createBooking('show-one',['A1'],'request-one');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer first');
  expect(fetcher.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer second');
  expect(fetcher.mock.calls[0][1].headers.get('Idempotency-Key')).toBe('request-one');
 });
 it('does not send an anonymous personal-data request or retry a failed booking',async()=>{
  const fetcher=vi.fn().mockRejectedValue(new Error('Network unavailable'));
  await expect(createApiClient('https://api.example.test',{fetcher}).getBookings()).rejects.toMatchObject({status:401});
  expect(fetcher).not.toHaveBeenCalled();
  const client=createApiClient('https://api.example.test',{fetcher,getToken:async()=>'token'});
  await expect(client.createBooking('s',['A1'],'request-one')).rejects.toThrow('Network');expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('accepts PostgreSQL catalogs and rejects malformed personal responses',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({success:true,movies:[],source:'postgres',fetchedAt:new Date().toISOString()})).mockResolvedValueOnce(Response.json({success:true,bookings:[{_id:'broken'}]}));
  const client=createApiClient('https://api.example.test',{fetcher,getToken:async()=>'token'});
  expect((await client.getCatalog()).source).toBe('postgres');await expect(client.getBookings()).rejects.toThrow('Invalid booking');
 });
 it('preserves conflict status and provider errors without treating them as success',async()=>{
  const fetcher=vi.fn().mockResolvedValue(Response.json({success:false,code:'SEAT_TAKEN',message:'Seats unavailable'},{status:409}));
  await expect(createApiClient('https://api.example.test',{fetcher,getToken:async()=>'token'}).createBooking('s',['A1'],'request-one')).rejects.toMatchObject({status:409,code:'SEAT_TAKEN'});
 });
});
