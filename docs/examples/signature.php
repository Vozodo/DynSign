<?php
// Example signature server for DynSign.
//
// Signature URL in dynsign.json: https://sign.example.com/signature.php?e={{email}}
//
// DynSign sends the email address of each account. This script looks the
// person up, sets the sender name with the X-DynSign-Name header and returns
// the signature as HTML.

// Your list of people, for example exported from your company directory
$people = [
    'anna.smith@example.com' => ['name' => 'Anna Smith', 'title' => 'Sales'],
    'juergen.mueller@example.com' => ['name' => 'Jürgen Müller', 'title' => 'Support'],
];

// Added to every sender name, set to '' for none
$suffix = ' | Example Ltd.';

$email = strtolower(trim($_GET['e'] ?? ''));
$person = $people[$email] ?? null;

// Unknown address: no header, so DynSign leaves the sender name as it is
if ($person !== null) {
    header('X-DynSign-Name: ' . rawurlencode($person['name'] . $suffix));
}

header('Content-Type: text/html; charset=utf-8');

$name = htmlspecialchars($person['name'] ?? '');
$title = htmlspecialchars($person['title'] ?? '');
$address = htmlspecialchars($email);
?>
<p>
  <b><?= $name ?></b><br>
  <?= $title ?><br>
  Example Ltd.<br>
  <a href="mailto:<?= $address ?>"><?= $address ?></a>
</p>
