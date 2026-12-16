import { createApiClient } from '@movie/api-client';

// Empty in local dev uses Vite's /api proxy; deployments call the configured API origin.
const client=createApiClient((import.meta.env.VITE_BASE_URL || '').trim());
// Keep the existing service return shape while both frontends share HTTP/error handling.
export default {
    get: async(path,options={})=>({data:await client.request(path,{headers:options.headers})}),
    post: async(path,body,options={})=>({data:await client.request(path,{method:'POST',headers:options.headers,body:JSON.stringify(body)})}),
    getBookingReceipt: (bookingId, token)=>client.getBookingReceipt(bookingId, token),
};
