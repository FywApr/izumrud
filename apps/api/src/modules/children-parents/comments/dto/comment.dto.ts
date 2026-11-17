import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../shared/validation.js';

export class CommentDto {
  @ApiProperty({ maxLength: 4000 })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Комментарий не может быть пустым' })
  @MaxLength(4000)
  text: string;
}
