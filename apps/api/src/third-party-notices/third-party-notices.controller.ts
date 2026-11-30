import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { documentHeaders, type FileResponse } from '../api-pattern/raw-file.js';
import { Public } from '../sessions/signed-in.js';
import { thirdPartyNotices } from './third-party-notices-file.js';

@Public()
@InternalEndpoint('The license texts of what the image ships, read in a browser, not an endpoint.')
@Controller('third-party-notices.txt')
export class ThirdPartyNoticesController {
  @Get()
  @Endpoint({
    id: 'getThirdPartyNotices',
    summary: 'Get the third-party notices',
    description:
      "The license texts and notices of the outside software this install's api image ships, as one plain text file written when the image was built. Open without signing in; outside `/api/v1`, so not part of the public API.",
  })
  @ApiOkResponse({
    description: 'The notices.',
    content: { 'text/plain': { schema: { type: 'string' } } },
  })
  serve(@Res() response: FileResponse): void {
    response
      .set({ ...documentHeaders, 'content-type': 'text/plain; charset=utf-8' })
      .send(thirdPartyNotices());
  }
}
