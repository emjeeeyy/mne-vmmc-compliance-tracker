import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Length, MinLength } from 'class-validator';

export class VerifySignupDto {
  @ApiProperty({ example: 'user@vmmc.gov.ph' })
  @IsString()
  @MinLength(1)
  email: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  otp: string;

  @ApiProperty({ enum: ['PERMANENT', 'COS'], example: 'PERMANENT' })
  @IsIn(['PERMANENT', 'COS'])
  employmentType: 'PERMANENT' | 'COS';
}
