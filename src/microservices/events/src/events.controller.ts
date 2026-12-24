import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  MovieEventDto,
  PaymentEventDto,
  UserEventDto,
} from './events.dto';
import { EventsService } from './events.service';

@Controller('api/events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get('health')
  health(): { status: boolean } {
    return { status: true };
  }

  @Post('movie')
  @HttpCode(HttpStatus.CREATED)
  createMovie(@Body() dto: MovieEventDto) {
    return this.events.createMovie(dto);
  }

  @Post('user')
  @HttpCode(HttpStatus.CREATED)
  createUser(@Body() dto: UserEventDto) {
    return this.events.createUser(dto);
  }

  @Post('payment')
  @HttpCode(HttpStatus.CREATED)
  createPayment(@Body() dto: PaymentEventDto) {
    return this.events.createPayment(dto);
  }
}
