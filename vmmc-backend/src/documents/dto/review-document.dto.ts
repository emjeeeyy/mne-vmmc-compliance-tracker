import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ReviewDocumentDto {
  @ApiProperty({ enum: ['approve', 'reject'] })
  @IsIn(['approve', 'reject'])
  action: 'approve' | 'reject';

  @ApiPropertyOptional({ description: 'Required when action is "reject".' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  reason?: string;

  @ApiPropertyOptional({ description: 'Reviewer findings recorded with an approval (optional).' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ description: 'Required when action is "approve" — the admin\'s digital_signatures id.' })
  @IsOptional()
  @IsString()
  signatureId?: string;

  @ApiPropertyOptional({
    enum: ['CLEARED', 'INFILTRATE'],
    description: 'The reviewer\'s reading of the chest X-ray. On approval an annual physical exam needs this or the GeneXpert result.',
  })
  @IsOptional()
  @IsIn(['CLEARED', 'INFILTRATE'])
  cxrResult?: 'CLEARED' | 'INFILTRATE';

  @ApiPropertyOptional({ enum: ['NOT_DETECTED', 'DETECTED'], description: 'The reviewer\'s reading of the GeneXpert result.' })
  @IsOptional()
  @IsIn(['NOT_DETECTED', 'DETECTED'])
  genexpertResult?: 'NOT_DETECTED' | 'DETECTED';

  @ApiPropertyOptional({ enum: ['REACTIVE', 'NON_REACTIVE'], description: 'The reviewer\'s reading of the Hep B titer. Required to approve a Hep B titer.' })
  @IsOptional()
  @IsIn(['REACTIVE', 'NON_REACTIVE'])
  titerResult?: 'REACTIVE' | 'NON_REACTIVE';

  // What the reviewer reads from an immunization certificate. Required to approve one, refused on any other kind of document.
  @ApiPropertyOptional({ example: 'Influenza', description: 'The vaccine on the certificate. Required to approve an immunization certificate.' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  vaccineType?: string;

  @ApiPropertyOptional({ example: 1, description: 'The dose number on the certificate (1 to 20). Required to approve an immunization certificate.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  dose?: number;

  @ApiPropertyOptional({ example: '2026-07-01', description: 'The day the dose was given. Required to approve an immunization certificate; not in the future.' })
  @IsOptional()
  @IsDateString()
  administeredDate?: string;

  @ApiPropertyOptional({ description: 'When the next dose in this series is due, if the certificate says.' })
  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @ApiPropertyOptional({ enum: ['Q1', 'Q2', 'Q3', 'Q4'], description: 'The quarterly tracker slot this dose belongs to, if any.' })
  @IsOptional()
  @IsIn(['Q1', 'Q2', 'Q3', 'Q4'])
  quarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}
