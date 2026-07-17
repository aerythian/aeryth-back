import { IsString, MinLength, IsOptional, IsArray, ValidateNested, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class ChatTurnDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @ApiProperty()
  @IsString()
  content: string;
}

export class ChatDto {
  @ApiProperty({
    example: 'Show shadow-AI cost per provider as a bar chart.',
    description: 'Natural-language question for the organization-scoped data agent (analytics and optional semantic search, can emit charts)',
  })
  @IsString()
  @MinLength(1)
  question: string;

  @ApiProperty({ required: false, type: [ChatTurnDto], description: 'Prior turns for context' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatTurnDto)
  history?: ChatTurnDto[];
}
