import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUrl, Length } from 'class-validator';

export class CreateTelemetryConnectorDto {
  @IsString()
  @Length(1, 120)
  name: string;

  @IsOptional()
  @IsIn(['otlp_http'])
  type?: 'otlp_http';

  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, require_host: true })
  @Length(1, 2048)
  endpoint: string;

  /** Header values are write-only and encrypted before persistence. */
  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(2)
  @IsIn(['logs', 'metrics'], { each: true })
  signals?: ('logs' | 'metrics')[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateTelemetryConnectorDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, require_host: true })
  @Length(1, 2048)
  endpoint?: string;

  /** Passing an object replaces headers; omitted preserves existing encrypted headers. */
  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(2)
  @IsIn(['logs', 'metrics'], { each: true })
  signals?: ('logs' | 'metrics')[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
