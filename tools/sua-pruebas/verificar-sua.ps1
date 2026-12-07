<#
.SYNOPSIS
  Dice que quedo DENTRO del SUA despues de importar un lote de NEXO.

.DESCRIPTION
  El SUA no devuelve acuse: acepta o rechaza en silencio y deja los renglones
  malos en sus ErrImp*.txt. Este script cierra el circulo: abre una COPIA de
  SUA.MDB (SUA.exe toma el archivo en exclusiva) y reporta, para los NSS de
  prueba, que hay en Asegura, Afiliacion, Movtos e Incapacidades; luego lee los
  ErrImp*.txt y saca los rechazos que son de esos NSS.

  SOLO LEE. No escribe en la base del SUA ni en su carpeta.

  Correrlo DOS veces:
    - antes de importar, para confirmar que esos NSS todavia no existen;
    - despues, para ver que entro y que se rechazo.

.PARAMETER Clave
  Contrasena de la base del SUA. Si no se pasa, se toma de $env:SUA_PWD.
  No se guarda en el repositorio a proposito.

.EXAMPLE
  powershell -File tools\sua-pruebas\verificar-sua.ps1 -Nrp A1234567890 -Nss "01999999905,01999999913"
#>
param(
  [Parameter(Mandatory = $true)][string]$Nrp,
  [Parameter(Mandatory = $true)][string]$Nss,
  [string]$Mdb = 'C:\Cobranza\SUA\SUA.MDB',
  [string]$CarpetaSua = 'C:\Cobranza\SUA',
  [string]$Clave = ''
)

if (-not $Clave) { $Clave = $env:SUA_PWD }
if (-not $Clave) {
  Write-Output 'Falta la clave de la base del SUA. Pasarla con -Clave o ponerla en $env:SUA_PWD.'
  Write-Output 'Esta anotada en la memoria del proyecto (sua-mdb-mapeo); no se versiona aqui.'
  exit 2
}
if (-not (Test-Path $Mdb)) { Write-Output "No existe $Mdb"; exit 2 }

$lista = $Nss.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
if ($lista.Count -eq 0) { Write-Output 'No hay NSS que revisar.'; exit 2 }

# SUA.exe abre el archivo en exclusiva: siempre sobre una copia.
$dir = Join-Path $env:TEMP 'sua-verifica'
New-Item -ItemType Directory -Force $dir | Out-Null
$copia = Join-Path $dir 'SUA-verifica.MDB'
Copy-Item $Mdb $copia -Force

Add-Type -AssemblyName System.Data
$cn = New-Object System.Data.OleDb.OleDbConnection "Provider=Microsoft.ACE.OLEDB.16.0;Data Source=$copia;Jet OLEDB:Database Password=$Clave;"
try { $cn.Open() } catch {
  Write-Output ('No se pudo abrir la copia de la base: ' + $_.Exception.Message)
  Write-Output 'Si dice que falta el proveedor, hace falta el Access Database Engine de 64 bits.'
  exit 2
}

function Texto($v) {
  if ($v -is [DateTime]) { return $v.ToString('dd/MM/yyyy') }
  if ($null -eq $v -or $v -is [System.DBNull]) { return '' }
  return [string]$v
}

function Filas($sql, $parametros) {
  $c = $cn.CreateCommand(); $c.CommandText = $sql
  foreach ($p in $parametros) { [void]$c.Parameters.AddWithValue('p', $p) }
  $r = $c.ExecuteReader()
  $salida = @()
  while ($r.Read()) {
    $fila = [ordered]@{}
    for ($i = 0; $i -lt $r.FieldCount; $i++) { $fila[$r.GetName($i)] = (Texto $r[$i]) }
    $salida += [pscustomobject]$fila
  }
  $r.Close()
  return $salida
}

Write-Output '============================================================'
Write-Output ('VERIFICACION SUA   ' + (Get-Date).ToString('dd/MM/yyyy HH:mm'))
Write-Output ('Base    : ' + $Mdb)
Write-Output ('Patronal: ' + $Nrp)
Write-Output ('NSS     : ' + ($lista -join '  '))
Write-Output '============================================================'

$totalAltas = 0; $totalMovtos = 0
foreach ($n in $lista) {
  Write-Output ''
  Write-Output ("--- NSS $n")

  $a = Filas "SELECT NOM_ASEG, FEC_ALT, FEC_BAJ, SAL_IMSS, TIP_TRA, SEM_JORD, PAG_INFO, TIP_DSC, VAL_DSC, FEC_DSC, CVE_MUN FROM Asegura WHERE REG_PATR = ? AND NUM_AFIL = ?" @($Nrp, $n)
  if ($a.Count -eq 0) {
    Write-Output '    Asegura      : NO esta (sin alta)'
  } else {
    $totalAltas += 1
    foreach ($f in $a) {
      Write-Output ("    Asegura      : {0} | alta {1} | baja {2} | SBC {3} | tipo {4} jornada {5} | mun {6}" -f $f.NOM_ASEG.Trim(), $f.FEC_ALT, $f.FEC_BAJ, $f.SAL_IMSS, $f.TIP_TRA, $f.SEM_JORD, $f.CVE_MUN)
      if ($f.PAG_INFO.Trim()) {
        Write-Output ("    credito alta : num {0} | tipo descuento {1} | valor {2} | desde {3}" -f $f.PAG_INFO.Trim(), $f.TIP_DSC, $f.VAL_DSC, $f.FEC_DSC)
      }
    }
  }

  $af = Filas "SELECT CPP_TRAB, FEC_NAC, LUG_NAC, ENT_TRAB, UMF_TRAB, SEXO, TIP_SAL, JOR_HOR FROM Afiliacion WHERE REG_PATR = ? AND NUM_AFIL = ?" @($Nrp, $n)
  if ($af.Count -eq 0) {
    Write-Output '    Afiliacion   : NO esta'
  } else {
    foreach ($f in $af) {
      Write-Output ("    Afiliacion   : CP {0} | nacio {1} | {2} ({3}) | sexo {4} | tipo salario {5}" -f $f.CPP_TRAB, $f.FEC_NAC, $f.LUG_NAC.Trim(), $f.ENT_TRAB, $f.SEXO, $f.TIP_SAL)
    }
  }

  $m = Filas "SELECT TIP_MOVS, FEC_INIC, NUM_DIAS, SAL_MOVT, FOL_INC, Num_Cre, Tip_Des, Val_Des, TIP_INC FROM Movtos WHERE REG_PATR = ? AND NUM_AFIL = ? ORDER BY FEC_INIC, TIP_MOVS" @($Nrp, $n)
  $totalMovtos += $m.Count
  Write-Output ("    Movtos       : " + $m.Count + ' renglon(es)')
  foreach ($f in $m) {
    $extra = ''
    if ($f.FOL_INC.Trim()) { $extra += ' folio ' + $f.FOL_INC.Trim() }
    if ($f.Num_Cre.Trim()) { $extra += ' credito ' + $f.Num_Cre.Trim() + ' ' + $f.Tip_Des + ' ' + $f.Val_Des }
    Write-Output ("       tipo {0} | {1} | dias {2} | salario {3}{4}" -f $f.TIP_MOVS, $f.FEC_INIC, $f.NUM_DIAS, $f.SAL_MOVT, $extra)
  }

  $i = Filas "SELECT Fec_Acc, Fol_Inc, Dia_Sub, Fec_Ter, Ram_Seg, Tip_Rie, Secuela, Con_Inc FROM Incapacidades WHERE Reg_Pat = ? AND Num_Afi = ?" @($Nrp, $n)
  if ($i.Count -gt 0) {
    Write-Output ("    Incapacidades: " + $i.Count + ' renglon(es)')
    foreach ($f in $i) {
      Write-Output ("       {0} a {1} | folio {2} | {3} dias | ramo {4} | riesgo {5} | secuela {6} | control {7}" -f $f.Fec_Acc, $f.Fec_Ter, $f.Fol_Inc, $f.Dia_Sub, $f.Ram_Seg, $f.Tip_Rie, $f.Secuela, $f.Con_Inc)
    }
  }
}

$cn.Close()

Write-Output ''
Write-Output '--- Rechazos que dejo el SUA (ErrImp*.txt)'
$mapa = @{
  'ErrImpTr.txt' = 'trabajadores (Aseg)'
  'ErrImpAf.txt' = 'datos afiliatorios (Afil)'
  'ErrImpMv.txt' = 'movimientos (Movt)'
  'ErrImpCr.txt' = 'creditos (Cred)'
  'ErrImpIn.txt' = 'incapacidades (Incap)'
}
$huboRechazos = $false
foreach ($archivo in $mapa.Keys | Sort-Object) {
  $ruta = Join-Path $CarpetaSua $archivo
  if (-not (Test-Path $ruta)) { continue }
  $info = Get-Item $ruta
  $renglones = @()
  if ($info.Length -gt 0) {
    $renglones = Get-Content $ruta | Where-Object { $_ }
  }
  $mios = @($renglones | Where-Object { $l = $_; ($lista | Where-Object { $l.Contains($_) }).Count -gt 0 })
  Write-Output ("    {0,-14} {1,-28} {2,4} renglon(es), {3,4} de esta prueba   (escrito {4})" -f $archivo, $mapa[$archivo], $renglones.Count, $mios.Count, $info.LastWriteTime.ToString('dd/MM/yyyy HH:mm'))
  foreach ($l in $mios) {
    $huboRechazos = $true
    $i = $l.IndexOf('!Error:')
    if ($i -ge 0) { Write-Output ('       ' + $l.Substring($i + 1)) } else { Write-Output ('       ' + $l) }
  }
}

Write-Output ''
Write-Output ("RESUMEN: {0} de {1} NSS con alta en Asegura, {2} movimiento(s) en total." -f $totalAltas, $lista.Count, $totalMovtos)
if ($huboRechazos) { Write-Output 'Hubo rechazos de esta prueba: arriba esta el texto del SUA.' }
Write-Output ('La copia revisada quedo en: ' + $copia)
