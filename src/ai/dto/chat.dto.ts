import { IsArray, IsString, ArrayMinSize, Matches, IsOptional, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ChatDto {
  @ApiProperty({ example: ['system.md', 'rules.md'], description: 'Ordered list of prompt/guideline .md files' })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @Matches(/^[\w\-]+\.md$/, { each: true, message: 'Each file must be a .md filename with no path separators' })
  files: string[];

  @ApiProperty({ example: 'What is the capital of France?', description: 'The user query sent to the model' })
  @IsString()
  @MinLength(1)
  query: string;

  @ApiProperty({ example: 'User is a senior dev based in Paris.', required: false, description: 'Optional runtime context injected into the prompt' })
  @IsOptional()
  @IsString()
  context?: string;
}
