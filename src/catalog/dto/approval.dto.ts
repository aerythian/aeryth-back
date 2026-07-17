import { IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateApprovalDto {
  @ApiProperty({
    description: 'Whether this organization approves the catalog item',
  })
  @IsBoolean()
  approved: boolean;
}
