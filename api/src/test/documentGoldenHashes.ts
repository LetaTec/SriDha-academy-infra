// Byte-level golden hashes of the fixture documents, per TEMPLATE_VERSION
// (sha256 of each rendered PDF; see documents.golden.test.ts).
//
// When the output of any document legitimately changes:
//   1. bump TEMPLATE_VERSION in modules/finance/documents/templateVersion.ts
//   2. regenerate: npx tsx src/test/documentExamples.ts --hashes
//   3. add the printed block here under the NEW version (keep the old one:
//      it records what earlier documents were rendered with)
// A hash that changes under an unchanged TEMPLATE_VERSION fails the test.
export const GOLDEN_HASHES: Record<string, Record<string, string>> = {
  'sridha-document-v1': {
    'invoice:intra:ISSUE':
      '2e60e69bb2842fe95dbe6e58f6b9c80b1e7cb142db1f06c42733a2fc8a3277b8',
    'invoice:inter:ISSUE':
      'f86ba1191965d42417daabd6f79f374b330fd3bd286e46718deb70552dd76a47',
    'invoice:odd:ISSUE':
      '9452fd607822fed83efe30cf4365816bd7407988f7330e49bbca13904858a4f4',
    'creditnote:intra-partial:ISSUE':
      'e73104a0f380fb0fc5bec31408ea45b7143229ba75fefd250432f5133bd8d2af',
    'creditnote:intra-final:ISSUE':
      '574f212a5449a69fa1a16e045bde778a80e6af8a95f617ed1d8b13efe708cdf2',
    'creditnote:inter-partial:ISSUE':
      '0e82daeec40cedac3ec80b0e01e36d15194171915141ae5012b4c4b6bccc1a99',
    'invoice:intra:SPECIMEN':
      '53dec36e92e14359e6be3acf6b4151a7af907ae170ebb0a7ab9687fceb1869fd',
    'invoice:inter:SPECIMEN':
      'a138ad93aaeb038259d774970260cdba4ad18c8bcb5b8cdd077cfe1a7b5bd294',
    'invoice:odd:SPECIMEN':
      'a2a61569587b7c3d61c648184a95cbd9cf0429c86e326d30347f704ef9f36bc5',
    'creditnote:intra-partial:SPECIMEN':
      '2ba28246d9bf280d0c9ccfe31c3cbd9bd7f70de67a575eacd35994b6265d29d5',
    'creditnote:intra-final:SPECIMEN':
      'f246fc5def12327174c6f7b1a7b7a961613a1babdb6c7fc8da4ce02bd1e48717',
    'creditnote:inter-partial:SPECIMEN':
      '87626bd33a7ab16b02836c168133d19df68bde6ddb1bb7c51892de6f9f402047',
  },
  'sridha-document-v2': {
    'invoice:intra:ISSUE':
      '737f983fa1e67e36c68e5112aedec694423155a17ac176d508b047f34cc03cf3',
    'invoice:inter:ISSUE':
      '61d1b29b33ffed015fa0b5aff956bd04378b0576050fd22615df85bf3ad6a327',
    'invoice:odd:ISSUE':
      'dcb286dfb0849e86bfc7ee654d97510ccec8ac715a56ad26aa8f4694ad1e906e',
    'invoice:asym:ISSUE':
      '85ffdae5df6cfcde54ee06a6738655952c7e48dfb40e2e3871b4cb015ddc0708',
    'invoice:indic-devanagari:ISSUE':
      '78df7261cc22417ad83c67d483b7183279b9fa5557af390881aede8d0b49eff3',
    'invoice:indic-tamil:ISSUE':
      '8a97550e92c44dff37803eca5a42cc5078b6b9d39ab2fec7ad6841c65d9fb1fe',
    'invoice:indic-bengali:ISSUE':
      '6a649573994bd5242eab3dff9d5a681682e596fb76dc3838f3aa27c0772e0896',
    'invoice:indic-gujarati:ISSUE':
      'ae953d6592f578677edd18ce0996a52f92895cefbd823e57d9dd4089e862ab0f',
    'invoice:indic-telugu:ISSUE':
      '8c7aa9928e1d6fe6efe96408b0f7187bf5bbadc86c37790d154c67e39df9dca3',
    'invoice:indic-gurmukhi:ISSUE':
      'efd1258dbc94ec77966810c8ca76bb5ad43cec8890a08958039d113b54b5b97f',
    'creditnote:intra-partial:ISSUE':
      'c96bbdff1499fff9058fb38b22689763b69f5096a7ffc0b45775e24e57c81422',
    'creditnote:intra-final:ISSUE':
      '29f7db1ace58c332a46ec362058d58609ae26670f1a2995c19ee051e757a9ca5',
    'creditnote:inter-partial:ISSUE':
      '8cfe9fb3424816a1439c9f0fadac848a71e0e6a22e3bd06b3b89f670915e19b1',
    'creditnote:asym-partial:ISSUE':
      'dbc56334c8664ad0359cbea9b2e1b212bab58d8924417650e79918759ac67854',
    'invoice:intra:SPECIMEN':
      '78917df7d12aebfb2363374797549d838fe48867f92c50351727329e1f6401d5',
    'invoice:inter:SPECIMEN':
      '72ea43b6992be6a32f65872b3808fe4d60fbdc79103c7862aa03227aa80d9353',
    'invoice:odd:SPECIMEN':
      'cf4757ac43218d0baa2233ba14c6ac01b966b08e1e28df081dd330aa6c25876b',
    'invoice:asym:SPECIMEN':
      '1fb27a78fab7623b1ddd8e6916b6d0b9c70dc50d78229b2efbddc2989055b4c7',
    'invoice:indic-devanagari:SPECIMEN':
      '01438c6558a436960a5155a6b1cfacc54b84e639e0677c1f795431d838b7d0d7',
    'invoice:indic-tamil:SPECIMEN':
      '8fb2c1c5a8e1764f086825b0492f5f858744b0903d9a1b39a22637187cb58c54',
    'invoice:indic-bengali:SPECIMEN':
      '1dbf91b6ebda609e2bf216c638a722ad0ffb91c3055d887de84c182120bc5cf3',
    'invoice:indic-gujarati:SPECIMEN':
      '83e084eb44491d565b5462774e6796ed4bba21eb6af030e89048e31e55949dfa',
    'invoice:indic-telugu:SPECIMEN':
      '7498b78c925f74926f102f39c84a4217b3e40b1bf952f52485f28117614124e1',
    'invoice:indic-gurmukhi:SPECIMEN':
      '9ccb3848b87b779f8c3f3c9363de03cbde253df8072d00e32a5defad0a8b5c3a',
    'creditnote:intra-partial:SPECIMEN':
      'edb6924fdd213c09a6a9ea08529af312e82e95eb56a2b753e51491e725e7b3ed',
    'creditnote:intra-final:SPECIMEN':
      'cfb816bc477b234ebe85deba0a177c53e4807d8e453881bfc85a2fb9a6652cce',
    'creditnote:inter-partial:SPECIMEN':
      'ae417e0ffea6ef371378b4dd82cd047377bc6767ea5346e182e73272f732c3ac',
    'creditnote:asym-partial:SPECIMEN':
      '534df31ad6919cb70100f20ec69d7b6b9743f91812f7bb8f7283a3b92a897efe',
  },
};
