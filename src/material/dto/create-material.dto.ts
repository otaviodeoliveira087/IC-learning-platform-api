import { IsString, IsInt, IsNotEmpty, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateMaterialDto {
    @IsString()
    @IsNotEmpty()
    mat_titulo!: string

    @Type(() => Number)
    @IsInt()
    @Min(1)
    mat_ordem!: number

    @Type(() => Number)
    @IsInt()
    @Min(1)
    mod_id!: number

    @Type(() => Number)
    @IsInt()
    @Min(1)
    tim_id!: number
}
