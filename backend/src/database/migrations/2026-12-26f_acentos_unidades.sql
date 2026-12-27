-- ============================================================================
-- Los nombres de las unidades, con sus acentos.
--
--  Se sembraron sin ellos en la 2026-12-26b y salen asi en los combos y en los
--  mensajes: «Centimetro», «Metro cubico», «Dia». El codigo es la llave y no
--  cambia; aqui solo se corrige lo que lee una persona.
--
--  Se puede correr las veces que sea: deja siempre el mismo texto.
-- ============================================================================

UPDATE unidades_medida SET nombre = 'Centímetro'          WHERE codigo = 'CMT';
UPDATE unidades_medida SET nombre = 'Decímetro'           WHERE codigo = 'DMT';
UPDATE unidades_medida SET nombre = 'Milímetro'           WHERE codigo = 'MMT';
UPDATE unidades_medida SET nombre = 'Centímetro cuadrado' WHERE codigo = 'CMK';
UPDATE unidades_medida SET nombre = 'Metro cúbico'        WHERE codigo = 'MTQ';
UPDATE unidades_medida SET nombre = 'Día',
       nota = 'Día de 24 horas, no jornada laboral.'      WHERE codigo = 'DAY';
UPDATE unidades_medida SET nombre = 'Galón US',
       nota = 'Galón estadounidense. El imperial es otro.' WHERE codigo = 'GLL';

UPDATE unidades_medida SET nota = 'No está en c_ClaveUnidad. BTU internacional (IT). Así vienen las fichas de hornos y calderas.'
 WHERE codigo = 'BTU';
UPDATE unidades_medida SET nota = 'No está en c_ClaveUnidad. Así factura el gas natural.'
 WHERE codigo = 'GJ';
UPDATE unidades_medida SET nota = 'No está en c_ClaveUnidad. Kilocaloría termoquímica: 4184 joules exactos.',
       nombre = 'Kilocaloría'
 WHERE codigo = 'KCL';
UPDATE unidades_medida SET nota = 'No está en c_ClaveUnidad. Se usa para el poder calorífico de los combustibles.'
 WHERE codigo = 'MJ';
UPDATE unidades_medida SET nota = 'Factor exacto por definición.'               WHERE codigo = 'INH';
UPDATE unidades_medida SET nota = 'Factor exacto por definición internacional.' WHERE codigo = 'LBR';
UPDATE unidades_medida SET nota = 'No está en c_ClaveUnidad. HP mecánico. Es como viene la placa de casi toda máquina.'
 WHERE codigo = 'HP';
