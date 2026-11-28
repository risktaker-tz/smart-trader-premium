const fs = require('node:fs');
const path = require('node:path');

const interpreterPath = path.join(
    __dirname,
    '..',
    'node_modules',
    '@deriv',
    'js-interpreter',
    'lib',
    'js-interpreter.js'
);

const dynamicPredicate = `  function makePredicate(words) {
    words = words.split(" ");
    var f = "", cats = [];
    out: for (var i = 0; i < words.length; ++i) {
      for (var j = 0; j < cats.length; ++j)
        if (cats[j][0].length == words[i].length) {
          cats[j].push(words[i]);
          continue out;
        }
      cats.push([words[i]]);
    }
    function compareTo(arr) {
      if (arr.length == 1) return f += "return str === " + JSON.stringify(arr[0]) + ";";
      f += "switch(str){";
      for (var i = 0; i < arr.length; ++i) f += "case " + JSON.stringify(arr[i]) + ":";
      f += "return true}return false;";
    }

    // When there are more than three length categories, an outer
    // switch first dispatches on the lengths, to save on comparisons.

    if (cats.length > 3) {
      cats.sort(function(a, b) {return b.length - a.length;});
      f += "switch(str.length){";
      for (var i = 0; i < cats.length; ++i) {
        var cat = cats[i];
        f += "case " + cat[0].length + ":";
        compareTo(cat);
      }
      f += "}";

    // Otherwise, simply generate a flat \`switch\` statement.

    } else {
      compareTo(words);
    }
    return new Function("str", f);
  }`;

const staticPredicate = `  function makePredicate(words) {
    var wordMap = Object.create(null);
    words.split(" ").forEach(function(word) {
      wordMap[word] = true;
    });
    return function(str) {
      return Object.prototype.hasOwnProperty.call(wordMap, str);
    };
  }`;

const source = fs.readFileSync(interpreterPath, 'utf8');
const lineEnding = source.includes('\r\n') ? '\r\n' : '\n';
const normalizedSource = source.replace(/\r\n/g, '\n');

if (normalizedSource.includes(staticPredicate)) process.exit(0);
if (!normalizedSource.includes(dynamicPredicate)) {
    throw new Error('The @deriv/js-interpreter CSP patch no longer matches the installed package.');
}

const patchedSource = normalizedSource.replace(dynamicPredicate, staticPredicate);
fs.writeFileSync(interpreterPath, lineEnding === '\r\n' ? patchedSource.replace(/\n/g, '\r\n') : patchedSource);
