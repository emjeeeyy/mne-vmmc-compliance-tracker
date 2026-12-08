import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ApproveSignupRequestDto {
  @ApiProperty({ example: 'VMMC-26-0005', description: 'The hospital Employee ID to give them.' })
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  employeeId: string;

  @ApiProperty({ enum: ['PERMANENT', 'COS'] })
  @IsIn(['PERMANENT', 'COS'])
  employmentType: 'PERMANENT' | 'COS';
}

export class RejectSignupRequestDto {
  @ApiPropertyOptional({ description: 'The person reads this in their email.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
