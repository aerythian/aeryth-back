import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AskDto {
  @ApiProperty({
    example: 'Combien a-t-on dépensé par modèle ce mois-ci, et y a-t-il du shadow AI ?',
    description: 'Question en langage naturel posée à l’assistant data (analytics + RAG)',
  })
  @IsString()
  @MinLength(1)
  question: string;
}
