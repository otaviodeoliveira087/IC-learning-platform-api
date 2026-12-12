import { IsString, IsNotEmpty, MaxLength, IsNumber, Min, Max, IsArray, ArrayMinSize, ArrayMaxSize, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';

class ModuloPropostoDto {
    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty()
    @MaxLength(1000)
    resumo!: string;
}

export class createCursoDto {
    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    cur_titulo!: string;

    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0.25)
    @Max(10000)
    cur_carga_horaria!: number;

    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(50)
    @ValidateNested({ each: true })
    @Type(() => ModuloPropostoDto)
    cur_modulos_propostos!: ModuloPropostoDto[];
}
