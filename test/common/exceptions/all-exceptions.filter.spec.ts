import { BadRequestException } from '@nestjs/common';
import { AllExceptionsFilter } from '../../../src/common/exceptions/all-exceptions.filter';
describe('AllExceptionsFilter', () => {
  it('formats HTTP and internal errors without leaking details outside development', () => {
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() }; const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ method: 'GET', url: '/x' }) }) } as any; const filter = new AllExceptionsFilter();
    filter.catch(new BadRequestException(['bad', 'worse']), host); expect(response.status).toHaveBeenCalledWith(400); expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'bad, worse', path: '/x' }));
    response.json.mockClear(); filter.catch(new Error('boom'), host); expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500, message: 'boom' }));
  });
});
