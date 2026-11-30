import { IsString, MaxLength } from 'class-validator';

export class UpdatePlatformSettingDto {
  @IsString()
  @MaxLength(500)
  value!: string;
}