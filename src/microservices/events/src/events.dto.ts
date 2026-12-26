import {
  IsArray,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Min,
} from 'class-validator';

// IsISO8601 alone also accepts a date without time; the API contract expects RFC3339 date-time.
const RFC3339_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export class MovieEventDto {
  @IsInt()
  @Min(1)
  movie_id: number;

  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsNotEmpty()
  action: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  user_id?: number;

  @IsOptional()
  @IsNumber()
  rating?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  genres?: string[];

  @IsOptional()
  @IsString()
  description?: string;
}

export class UserEventDto {
  @IsInt()
  @Min(1)
  user_id: number;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsString()
  @IsNotEmpty()
  action: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(RFC3339_DATE_TIME, {
    message: 'timestamp must be an RFC3339 date-time',
  })
  timestamp: string;
}

export class PaymentEventDto {
  @IsInt()
  @Min(1)
  payment_id: number;

  @IsInt()
  @Min(1)
  user_id: number;

  @IsNumber()
  @IsPositive()
  amount: number;

  @IsString()
  @IsNotEmpty()
  status: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(RFC3339_DATE_TIME, {
    message: 'timestamp must be an RFC3339 date-time',
  })
  timestamp: string;

  @IsOptional()
  @IsString()
  method_type?: string;
}
