(() => {
  "use strict";

  const FALLBACK_AVATAR_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAMAAAD04JH5AAADAFBMVEUYOzUKMDcHKCYCFxYCCQoAAAABCwECEwMCGwoTKgsbNBInRhgsSiMtUSkzUysrSyokQyIWJwgbRTcDGgQjOxoIJAkIJxUbMgsiOxMqQxsTKxMoSTULNyQBFAoLGwMYOCYKEwIqUEsJNxYrWEUSEwATGwIKDAAYRCg1VDkbGwEZFQIVUS00SzUmOyYZNRgbIwMrVjoiIwMnKQYtUzM0WjMqZlIkKRUoNwsiMwsmRio5Zzg8dFU5Z0k0WzoySyM1PBQ2NwowQg4lGAE7Yzo8a0NHeVpMgltEelM0W0RDc0tGakZDaztEXDY5VCo2SBY3Uxg7Y0NCa0NDc0Q4aVRKhVhEekk2ViYZOA0iMxNThFtTg1NSfEtTdUVUajVHZSlGWidWWSZHSRU9c0dTi1tMeksrRBNajGNmilZWgkpSekNWZipQTRNLfFNSeldJhkdHdioUIgRmlmVjmmtqnGtmhkhldElUkmNbk2Rak1s7XDpkm3NppXdzqHdym2VolFlqkkxkcTQ1KARYh1VjmmRUdTlGVBkLGgoaKwtJZjZzpGpxml1ai1xpgTtMZxwzVDM6XDIpORdKMwt2sXsqRCMzSxp3t4gXKRZDdFI8YzNDYzOBvI1HdThMekRMc0NKcjwnVxcYRhUJNQw7Wix3upKBxJM2ZBxuoVxDazQ4ZSg0Sic5dzYtbSpKgjAUTxcKAgATAgAXBwGAw41zq4VIhzg7gzobZit7xJRpomsdZFY4h0tHkU5KiGZmTyxQDg9FAQYoAQI5BAhmLhNhGgUzAAE7AAFMg2JThGJbk2tljG5lmXZZd2RMak1XiWlqrINGfGJztYtlp4ZLdEpXaFgwMitRVEpzwpRTi2NjontPSTNTj21cmnNrs4l2x5dzvJNHJSdPMjJGiXZYl3dMknlcmmtknINRFChXmoRtsXtIBhRcpIdkeWJabGA5FyQ1FBBss4xirJQwcmtXNUQWTVA7g3VdoHRquJQHERMDGiRKlIYXPERYlmdxwZQ8i4JYqJJ7y5mBzJep9wtHAAAky0lEQVR42rWbCVjU9dr3x22QgQaQHWQpAcHYQVkERPYB2REYEFCWEXVABAMRRWU3ClCQJQER80X0pB4r7cQpPRmMJC6kYmCaSGmep8xTWR479bzf+/cfEBXM972e576uLpVlvp///bvX30w83pSp06bP+F80Pl9hpqJASfmll4QqKqoCNf6T3+bNIoD/bQJ1RYGGkrKyiqqGQPMZAN5UrWnT+f9/r/3CCOqa2gIdXV0Ngd4zAPq82VrTDKbz/8cQJnwhvoKhorZAINCbAGCWERHw/4cI+PzpE74Un29sqKaop6U182mAl3nkgpkGCn9KwOf/OSWfbzBzpsGEP0ahoKmpqa7w5Dc5AID9uQ/4CgZ/iomI13r2KccewEBd/elXIACjqfgd9RcAUGe//7yf4xtoTcXzGEz8I3DCM0/Ae1kfLpiqpWnwAu5lBBMijH4JALNnz57EBeN+7gkAfXLBzD8HIAJDQ0NjhvD0dwwMWCpzAK9ovnhE8+YQwGwtTYUX+B2EsompqYmxsdnTAAYz6eRhClqz586draXw4gDm+vpGRnr023+iTd83MwOAhcU8E7OnvjsTuq9oEQH+8uqr/w8u4FlaWhlZ62k+H4CLHj4fAPMsbGyI4IkfV9CC6quziQB/m2P76isGL0rAs9QngJnPzS8+f6amluZMY2OTefMs7Ozt7e0snvSBwiuvOjhCdqaBgdas+fPn2859YRcwAL1Jc4B5HiGmqWc9d671Ajs7yDs5OTk/ScA3eMXF1dUVBFp6c+csXLjQ7dUXjgIEIUJgEgfwR01dz8jFwd1d6LHI09Nz0eLFi5zsvUzGfgWAs/W9fXxcbedaz7Vd6Ovn7zpX8YU9EGDrYqQ3WfE0YAUSwS9wsfURiQKDlgSHhISEhoaEeNpbEIEccOZs/bDwCB9XRwfbSD+/qKXRMcbPPsgkAG5wwcSViyYJTU04Z4aZSayKj3+UOC5+WUJiYlJS0vIVKzgCzgy0jGzdRP6icB+fZL8UcWpimin/Gf1JCHhuAQ4AmPj8EXp6moYU+87REVEpEsnKlemrViUkrF6+fM04AkTeXNtIf2mGr29UVFRK5toQiydfSAFdZLI2wgskgAknInKAnp5iljEA7KMj4iTrsnNy1q1cv/41QgCB3TxjVntQheABf78USW7ehpS4taF2T72OurqmuvokBLzAfBUjzUmGCHVFPT09NVMTk3n2oUFxko0FmwpyNhduWb9+61YC2GZnYcw5QM9I3y21aENxdnZxUUmp/ZNlCuOQoqKipvokAOGOLtZlk+SgoaKetaAcdcfLPqQiXpKzCbZ98+tbtowjUCAHWBvph0kri7MLcgrfeNPJZOzkuefAMBSjraipMGEY8LyrVPWMJwUQWFvH2tt5eW3zTFpVyACI4HUQLF++IsTT087UmNqAtZFLgLRyXU5BzsrVi+3M5CEsb94KWdoxMTHlWZN4oFrFOmuSDOEbqwmsVVVrnOy3ee4oLVmZs2nnTgBsJydwBIs97U3LyrRwBHPdpRvW5eQUppc62bC+RoMoTEFBwZABaGcZTwwgnNQBM/hmWbGqtcoedYs9PVcklWzZvnPXrl075QSvIRBLQ0Kc6usVtfT0rI0cGlKKi4u3JKywz1KXu15TU1tb09DQNKs8RidG28ZwYgBljbJJi5aZTazqS42uTUmlpaUJ6wsB8NZbbxHB5s2FyIXVSUl1ITX19YhUPSMHUS4A0leHOGnLWzufPbpaVlYWRnKdmHLTCR+Up6Gn8BwADeXG3c3NLa0VJemFm5n+WzgGACAdtzKCmlg9BqCfLM4rzlv1ZmhaDAi4KGC+t8my0dZJU0rTKTedMAjryybvg8Y2NR6NEanpRUVFKws3b+IA3pIDrHyNCErrNOACrfp6F5+ovLwNqxJD9+xp26vORYGxWkybc7mNjXNaXXS0h0a54UQAz9Hnm9rVeLS3xqev3FL4+nYcwL633n5bDlC4Ei4oWZ2YFFITWw8Ea5ewKEluyqrE/XuIQIE1UYWsmDYdBhDd1Bok1FCcoEXyFCafHw2z7Jxr6pIqlr22Zcv/2U4OeJsAQLB582YArC8pSUgMrquxRhRYu7gvTalMyexIPLB//542lvTYA2J0dOxtbOxCElubm72Vy40nAHiePn7V3mlRSOnqretBAA+8zQh2US0oBEA6AJI6azWsra2NjKpEUSkpmbvXdhw8eAgEGJ/VNfcyAAu7RQTQWlduNgHAZPJI36wsGwsLCy8ve881q9/Ysn0TB8AIcAaFQEhfldCU1GllRQDCIHSizL/shh089E7b3r2amnv3xsQg9uZZLEpqLSlJDDHlvygAvAf5LFP0ocOHDx856rVtzer1r3MEf/3rW7uOkQtAsDJ9WcWS4E5dAuhsas6My4T8u+9mvnfo/XfeaWvb29bWFmODMS7tQEdrQqnzBA6YEIAeX6283MbUbLR6Hzax27H8jddxCsf/CoJ9u1gckg9eK6lgh2BkVNve0YwTWLv23cxMImAIAMgyMbFROtCUmLjYYsaLAVD0kv48M/7jjcfYwnPNVlYLj78NF+yUH8LK9SUJSZ0eFAVWnUs6OhLffHOU4ND7e955R6lN29TEVFvpwIEDIXaHXwyA6avZ2JgcHrcQ0xftV6xeTwTIA84FrzMXJKAa4QzqrWs8okNhpWv/8i7svYOHkJFKMWqmplk6KAOh9hMdwAQAFH1q5WpZJuzvY12cTsUJBCcYwb5dO6kpEsDWhOUohwJkYr1OWlqak9PiUPjg3Xf/spYBaCOUBEpKdWnOJjNeCIA7/vIsCljoI5QVHreWxaWr04lg3z7qSa+/TrlYQj2pRqCmBmxnZ2c7GzunkP1r1/5l7VrUA5TlcrR0XaVJ9Z8GQPjjdbTLs6hxQB/JNNZc98a0hZQmFBEBmuJ2DuC1BLTlRU4gNoSvbbKwOZrZOIXuf/PN/ftD09KctWMwUmCqmVif/zQA6ZQ7OzmVm1IAalIayes6HLC3TSkNRakoZ+cuakjbmQO2rl6+YoenvQ2trMaGpoas4xmXO1E04ERitEk/Rs14QnkKsKcAFDQVBTppTs6mtI2Qftve0aqKf+1JCwkpTUynyWg7iwGaS9bs8NzmxS2LZqMzh5mpUxqZTkyMQEBz7UQXCpzxnnKAYoySEjxHJUCzTQl9BQTqCgY4jHfeQZvBSoI4KMzZzpJgy/o3tq7ZsWObl5eJmZncpfJXyopBSLbpUAxkGU54oaFA9jSAgib06+oYgLF2GxT3vNP2yt5XXpn7KulTWC1eHJJYguZM+pwDoD9v3tM5xs0CCKYsQ4WJ9EmdXbfwnviyIUaHuhAAzDMzM9RW2sMI3nn1/fkfvA87dOjQHhyP/eLSkvUrV26h8Xw10yeAw88QsGQynvjSjlYFTYJTeAIA/RunjEHPfp6xsWkM09/z/vvJf4MdPES2P63c1MTCE/3xjTfe2Ap9DgAIz7iAXefwJ9s4II/MBcE4AERAlrPTYrb7WpgAgHng/UMH//ZhFwjeO0h9VgeHc3geEWwdp4+13eLpRJt8HaRcgzwchOTljf8F4yzkIBZwJ2cbE9MsAOzfj6d+L/PDDz/8G0M4sEebPSn5YDXWM0Qg07d3qnGym6zUTOAArteT/mMAiktjUxu6gPBcVONsY4pBas/+A4cOHXzvbx9yBABI43aIw16LSiEv18fassiDIvcF9UkJZcsU8o8B+ByAqYWdvfOiRR66sTY2VE0OHDh08ODfyAUffpj53sH9coAZZvYhK8bOf9u2HaVJS5LqnF7IB6MFwMzMTAHFizfuqwzAxt5JN7i6XdmZZslQuODge2ivcoDQttEtysIzZMUKTy8OYMeK5asTEppCJml4z2ExM3vGAzaxtcFBrbsbicAJBASAGYcIkl2jlUbHOhN7xMo2r6NHjxIA9FdhOAqxM5tA5LmXNfzxQUgnYyPQUGlsSV3V2qjrjNhaDB9Qc32Xhoxk1/Y6Z3lVN8PBb7MjAMxrcAAqQ1F8RYjFs/J/csf+RBqCQE2gKvRujk9f1RFcY2/vTD44sPYvsHd3R7h6V0ePBsFhC/tt9nbzjh4BgOeK5QnpK1euLFqW5Gn2jLzCCwOwXca0XEO5fXdzScnupmDdWCedNN260AOJsAONrt6N1dF1NnKAecgXr6NHDh8GwBoOYGV8xQqvZ/QVnu+Dp+cBvmG5Tl1S4lqMd+0YNnV1dZXrQplFtzdWt0ePHTMDMDlMADvWLF+9jABeS1ix7fCT+mP2ggC0k5vaLw4tTUxMiu70qK1VVUVzQnVOq6sjkBAniycBZhAACBJegz4BHB13ogoTIDwNM9FYboZi4BkSUleH5weAUhrdjeK/RYs8cexm8p+xt7eTA2zbsebvf9/6Gmz5jjEA1vBGJ1ru79yF1syZ7L6K/xwAen0Tdins7Byro6PjbG9nY2FjQSlvgTbJftWEXRnPg8OPen20gyPY+ve/7/j4pPwM+OqGjwEUDNQNYGhBejSgCRQ1xy6HJwFgEGbzTLOoqdrQBT1GDpixMZs8+MY28Ii9HZ3HkZOnPtrxj78z+8cnowAYrdTYKMAuEmdqaqobGpJ8G060TkmJLq3UGcJzAOSJSYMe6XLvF+Cv+GpZfU1NDTVNABw+efqjTz75ByH8AwCnj9BvGgusNASKWeyWSmGmppYW3Rep6QmYPgzTYowiG1WeCzA6OREAfxTAsEyxXqPWw8OjbhHXAY+c/JQRwD6RA5hZq7g70o0E/bYBXbjqKWqqqdUL0lgoh1JU002K+thENFmiMAIDhgBcM+OyrPp6DSuPzuDg9uBoj8VOFnD4kaOnP+YIPvnkI+4I6qvcGsLzPWKzGIG6ph4HUK6jNAYABB3EgjpPrm5g8DwCdWqchqZl9dZGLirC6iZmSe11i9F+sD2fPP0xIZA+c0CZSkN3j58ov07bUJ0jUJQD6LKcpht3ZFmakkBPkzdDfttL75tNRjCT5gc1NT1ro1oH8yUVQa2wioqKxCSPRXbY348cOXry9Kcfk31KDjCzcuuRyXLjWoLTFJkLDMvoslZRUVBD588BhIZSNFrr8Wjmh7ye9SsTv9vH3GNI2SCwVlWpyg8PDGxZBWtpKUmoSAzWtUc/IDt68uTp06dPkgPqw3rO9PZmV2YGBavqlakrqJdpsps0gYbueAAQKOkIeIQHeaO5c41emex9A1pYy7U1XBwcvSugvwz6y2AlJSUVSzprFlhQS6CLjCNHKADKzD8701tQsDEvJTWoysWoXk+LbjKt29pUa5WVKXifBDAkPBwtbK7R7MkQ0KRiVYWN3k0VFS3LlnH6y+LT04uKlgXmW1rVs6n8MCsBZlZn+3o3bSooyJbEpYab6xsZWZPNdXFRURHCgjsBER0cHE3ZqKPNy8pi+ioOjo6OtnNmzX0KQX4/gR5VI2wMQuhVVCTgyZclBJ5dlr5y3bp1xXmSjLMBQBj9jfpA6B87tqngRLZEnBFmTu/K4fkhX1VVXZ1f3d4eTCbsRDHQcXbm1dfjbF1Uqty9XX2S3dxsXx3nhbHkBIBAuTGipaJiSVISpq+EiorAs/GVxdknCnaeO9fb2+cbYFXGlcAyy/NnSJ8A1knEDQGWLlYAIIn8MJ+goI6mJUva26Ojoa/jhH2eF6uhW+shrHIPCxc1NDREuoVxCHz+dAODsU8V8PmKqt4RqfEtBJCUiAwAQEZedgFW9QsXLlw8t1EiNeecUB9wvpdu9REEBJAhygeBlVWtSlVYskjU3NzaUQGCYI+6mlhnMp6GrkenEHDhIqk0w7dBlOxmazvXyJrygt5QlV9PlBk5JEvj4uNbm5LIloDgbIZsY8GxXfuYXTiXLc4nAjOryL7eAqZPABKxNNzcUt/FRd8hTOQvTY2PX9Va0ZQU7VETiyZTrg0A6AdXk/5SaXxGRka/yCcswNbBRRVmZc2V6xl8g3p9N38xvWsmJxgFoNuSt94+fvz4vmMbxe71ZmZlVg09vb2bCnqhn71OJunxFeH1bC1twxr8pX7x8XiFjsRg0qd7wCxtZx6V1eqgcFF/KvD6+1sCw8PzzR1UMImoasSqmbKGZlDvEtbg1yMRF8UvozigUKwI/ByPCn26uwTAvmPZUpf6svpLZz+T9fbmMIAzMlnP+QY3t4CAgLAGX18/eoT4VqSuFV4Z1d3YNEub1ykMXtJUEQj9/v5ly1DhmpqqhSrKtTU4IzRiEBiUQV/k2yORSCqL0uNbgNCESGIAF/YdP86uTwGQE5e/oH7Bpcufowxs7N14Jlsmk/X1dPuCIMxtoa9fd0+PWByf2tLR3qlRX0ZrM6bwcl5wO/RbWpqbm+P7W1rpfcnS0LrFLELsy21Qf5GkluAnfUklCFZxBOwIzl24cpwj2LfrWE5R4KUFCy5ZXv68p6/vDJ5eJhsY6AJApFtkg29XT1ffgDglStofFFwrB6D6xmtvbOpobS1hxY30S1eEYPCywWZG45AuCoSDuw89f15eYSUB4BRaAlGPMnpkVzmA44iCfbs25RSdNb8E+2LJ55991tc3KJNIerq7z/siuXy7u7r6+sCTIo5KBYC1YpkxezdJUcBrh34J2apVTB/yXhampjZqApReb7eF+HWR1C9FklfI6adTpPSnxmcU5Q4VXNt35csr1ykNdh3rPZNx9jL0b9z46ouzQIDDo6S+OHrf891dN28ODsMjubkpABCqIr/KyjQ1FbUFurymjoQSuZH+Ik87C7qdULN2Mfdh5AMpUWJ6/MLCoiI8PywjDiaWkAOuX7lyhdMngM8vf/HVjRtEcPksDPEcKGrwPd9189atW8PDwziV3AE/abijsoY12rNiuUCgq/wYICEBx8/eCTQ2LtMzsvXxjxrIlclGRvI2bMgrLiZ9uB+pimhISUmprDxz4tyFfVfgAJSiC8e+7j3z2eeXLwPgm29u3PjiiyWWnZc6O83dcPo3b92G9fb2EoGfb4S3sBYE6I7Qf4mXWJHAWWJS0goMWfNIv37unOSolLzsjRs3FhScOLGueB304f1ln2dkSGSyPDqMyjMFdxgAyZM+AIjgm2+//RZOuHRpgZfFAivzyPNdw7dv37379dcgyB6RDfg2+DiqqGI0FtDH25R5iVTaE1avxuOvWGQv1zeyTY7aUJyd04u2SgQ5xYUr09NXLTubkdEnI4CiIrGEAC7su87JQ/+f/zUG8O133y1YMO/wYeN6/cjzg7e/vggbBfDzD88XKisxgBqlOh7tfatXr36zdAXTx/RrXGak75NaVLgum/Tv3LlTQABF6WjAZzNw9IhuiViMv2wsOMe8f4zJ//Oz/yICAvj41Knvvz9qxkp45M1hpi8HyAMAzgCDAEeQxqPPI5SWrllD2cfuuvjADuiPW1m4Loe6CgEUEACyrx+1WsJMLO6RyIaunjt3j/P+mc8+gz4ICACT2aen2Gw0Yzov8ubtixd/+EEOIMsbQBq0e+gKtLW16wXaOjo8kl8Bo7fC6YMpfH6ZlXlgfFEhAAo4gDsF2cVUhFv6U6VScU+PhEpaTx8AQFDAnM/EyeQAp08ePcwB3L91FwByD5zJq4zKbG2KrtPRLseMWK4dq8Nj8js8t22TX/Xxja313Ui/cPP2TZt2Hjt27hwACotQgkHQT07IgD4ABmVDvfSi/8TJf/65XP9fowBsOpthMOv+8N2L9+4BgGVBZVxqc0e7R412uRrGXCRiLG8FvQvP5LmBYnq9fliGZN26zZsBsPMYHTIAJEVxVH9QAwMptf19peSC4eEhkv/iiy8uEwPF4L+++YgBHGUnMGPajz8B4No90t+YzelXB+vGlrNmqFgeG8ujqx67MXnou0A/OzsH+ts3HeOCrCA7j8IuQ9ofWJGPzubmhu6ZAR8M9slrz1dfXWb2xVekDwDOATO0Xu4avnju2rmLV3uHZLkpeIrWJjRjZwagVi7Q0eBts/fymneUmycpAFUCM85szIFtwgkco1njwiYMF1TEJH79gfnmnAUEnvU9fx6l56sblHYfMYQvoP+R/AS455n68k0AnDt3dWhINkD6EU2IwJpYgTbNI5jGlHl27KaZ6fMVFK0sA8Vncljqk/6ufcev78N8WXD155+HZLLB7oYAmm+MjKz0LQMiGxrOkj7bSL79Bghf3fgIOfjpp9gP5A80dT4ALhLA8IBYiiMMahd6oNNTDirpKil7CAnAxIy9QWasae2SLxLTZ2VOwAMFDAAeIIBz5xBGV4cHuyMDLPWNtKZN0zJysZ0TEHDpu1OfMjv18bfMyP+PHcCfMp+yEADDgz3Qp1nDAwA6OhpKqsrKLwmDq3nofSAwMzZVtHapCk8tyluXw9kJ5AC9O7SLEuHavQcPHty7ePtWV+QcF/ok9HQgWFld+p7WIWafnjr1MbedkQPkIYAsJACwD+WK+8O9q6uF0R44ghpdVeWXXiL9fB4NPmq0ub/k6C2SpuQVcwDrGMAxzHw09l5H17t+nRHcjNSfTR/F5k+fXvbLL6MrGccwamNV4Ncf799iAD8PDWSIvKuEtJR4eCjXKquojAJ0qri41Lo4ODS6Yi4WV+YV06eVYDkIgp0oAxdwCqQPu/7gwcXbD2/OnzX1l3GffDr8mGE8wfRffvn11ykEgEJ09ecRjMf5lp21tbXKHp0qKhhzCICOICDA3d09ICw8XJQqFaeg8a7jjKUh5eG+68ePX/mS7ArzwcOf5v849YmPXmE/PylngDgLyVPfXZoC+/cHP1EhPHd1JCVOFFalTwuCMraAqirsYQQgFPLCw8KgjvKSmhpXVFmZh9b/GODOLpInYwAcwa37H0xEMCpPofjNDcuXX/73v//9433MAhfPFZzAohpOWxptKMKq6nxvb3d3RyEHQOqBIkxZ6XFFRZUSIiguplPYvv3OHYw8x1+Q4DR7eCb/zb8uXw4gAgA8vH3x6omRvBRpYJg7diRaEaubgsJ9fLwbHbEhCnk+0A8PPMvmvPh4TFoSjB/F5IYc9PvrBMAGf6ZPYXDv7t2H9+fPevJ/Sjh88vQpLg+/gf0LAJfn8Hg8ANy+fbFADhBgrm+p4gD9jtaIiAgfV293x6oqXqN3WHggOSE8EM0mPoMREEB2wZ1r9+QAchcwgAcPfrh76/583pMER77/7sY3cmP6llbWRjx2BFevjjzCMCoNdAtDvDmSPrYARuDtXc2Lbq9GeQ8Iz4ctCWxJJYK8vGx0gzGA42/LjwGpCAPC3Vs/PUVw9LtLqIQcwFdkCywwWc26/9PD28NDI3m5KSl+/SJRMjwfFET6qalwQriPqytPubPT0tzc0hJ/WJrnU5PBrCGRZWej/I0CjBrTv/4bCC7e+unJOPgFC8ll1GICuHHj+++9aLSYxpv/00O5fopYKgUCZCNoC0pNXSqifx3k1bqodHbWWlnVIECJoKVfij4nk2VvZB7Yh6mfe/oraAuoCNe5SLj78D/3f5z6yxjA9AWWAQTw3fenTp48Mq4Q3gJAbkolAMRxUsguTW1mhj+WLk1OPshTdXFRrampWbAgVsMKGZIfBAQ/8QBOgVxw7QJ9WABG0jSAX5cXRY5gyuNjKLOytLyE0nz0yOMLeyqEAJBJKsUEAAIgpMoJKAySDwKg1kqjJnYBA3BRQWnyDgpf6heVC4ITNJEyw2ByDdIX5FWZOeGH3/9z/4N//zpGYGKxwGvekfHv4P4yBXVoeBgOiIuKEpNhoYmPX8XJs8/7AKBWVUMjVlBfXx9bQ0kqDHZ098ZOgq0gr/gEs2JMhyfu3Ll27do9GAOgjADBQxSEKdNmTGK/TPmRnQDmwFSUWSm2KXEKtotVra3Nra2t0O9wRRDSNUBseX15+YJYK7rIUnEAQfJSaUrlhsJCWkhWrk8v2pBH3sBgce8ebWNcYX7AIYxzwnibPo3TH5ZJopaKkiNEqZlxOAisV80lu3fTVefujg7Xjg7OA5hPnGM1EA7oS9iH3b3RGVAX8dOrSkpaWyMyUx6NYEvaePXcKMAfXG/4ncXi0wTTp/8ybeqPH9ynAxiWiaURPj4+EUtTCSAlhX3YqaOjIyioo6OxsZFXywjIalyUlem6sFbFodE7PLAfhbGkpCOxqbHRNULaNYiNCJsKRoPrDOCPLx+fw5Rfx9ojTQrTfp06ZQqnj0lMJu5H+vski+hckQ5Fcc0EEARjACoeyrq6GhoaNWgTKsrKdDfkouJY3djEdsak4Giho6OrT7Jf1wCtqr3Ycu79xhH8QRDyYPxxypSpv5JNpR74I9Tv/0T+B4Akoz/ZjVwgklIowgeZza1MPwj61bwqIU0IeHSUaeFLynCHhiolw5IlTViagjuFwioKy4VRKQMDBPD11xcfMIJRhAc4h4c/3QcE2QeQht18+JASECbry2BH4IMwwFpDAHHxza1BQa6oxI3VjryqqvZ2NGcMBe7mjkK4Q0NDt7azMziY3YZ1qlDzNncPS46iZX1kCAQXLz5gcfAHZ/JofPif//xEyjdv3nr48Pbvv/9+9+5V0pf1ZKDq+vhwpwAn4Azim1sAQPrVQh7c4I3UDw93C/POb4/20NWo0dWFU0JLS0vhAWGVA8w9bGFUV+7I0M9XyQOIRCoHEP9vGHPDb2D4/Tazu7//8MMPD3744R5NggQgXcoA0HnCfERLM1EL0lNbIoLY8wcLeUFBKM7og/Th/SYGoKGrSxfaodBPaq8iAEfvyJ+6BrEKXmV7LkrkvXsPHhOMMZAy2W+//fYAkwOGcZmsz48cAH/nV1XhKJObM9PT01ObI8KDvPMxIivzmlMz8aX49NTUlt2JScEeurpKSrq6AKiLTkpMbKpGA8Xzd90a3kirKJtwyS5ee/DgypdyBLkf0KV+u3Llt9+48e06AKAv9hVR1yN9B7qQDtrdnJnZTGfQiBVBWZmXGkcJH0cFqoMA6Iaytq6uziO4vSmxowN+C3Mb0wcATnZkZGjoZ0TCg+sUCP89DuHL0eA8zgA2yvq6ff1FET5h3u7mzJVIaVQhFOKWjqbqdqGykjKP6VPJYR8QjRaqkCEGhBgcOnYH+fi4RS7sHhwm/zMHDA8PDg4MDg7T1g+EcV74Y7yx4W1osItu6cYBODa6uu5uXdXS0tqB845WVlLiicVFVJ8qi9JL8LVqR0xJDirIvfwO6hZB4ZELfbu7Ho3IA+Dr24ODXd3nu+GS4dt3afFGQhw//sfThtS4d3GjDD8KAn+RTxhyjAEcOODawepwEzsBBlAJQ3KmL2sNavL2cQ0Lw9iEuZFuD1tbsIt35z4ip4Ogt3d4sMvXd+HC811070aFli5JMLl/yR3AqP5xpCZygC5qfX39/ND42RjsPg4A+hyAH7uBBUBqan9geISI5ibkZVBLMwCQHVK/gdxHeUQwPNwrk0gbImEL2dVfVxcK9NBQ71VKiivyHsXVxwt4/iG6Ke7284uK8otaihelUuPeeKCREezuaMRYzgAGBgbYpVMURia6g/FfGpEcEUHZsmoZDam5jx7l5aERoK5K4vrDwwIC5kfCBTgJdgU7MNAn66X4oE59nfoE4u/CxYu92Oh7ekh/YKArJYqOIT+/uhplBy0QzSDIFQQMgIo8APz8/Oj2BX9Il2JuosvQuPT4uMrckREAEIGsMr5liXnAnPkA6O6GvhvicyF83COTDW3svUoDFBsZLiABe3tlBNDjhwqem5vbBQIUuurqdhA0ggDdqBFloI4AugYkdOnj5yfOELM//f39o/xoeCjCIDAyMpLHAPIq41uXWJrPmQN9nKufv5u7Lf0jsqGBTgkQFCd0G3FOri+TSfoGSP/Ro0cgCA+jd6wIAPnVIXdBHc8PXgRpjxhDWw/dyYv9pFK8/kDlBrKRUYC8yvSWJZaWtqRPAFJRgL6+/pw5AQFubg045S7k5uAwGd1cMfkhVIxHePzcvEe0GIgAsGRJ4ziC6mChMs+3u7ubAYC1pw/EYj96vgFJLumTAx7loQ9jrmsJNDfn9BfCR0t9zPV5s0BACJFL8RU8ChgGu2imluUSzc8gGJERQm4KAtGHPHDgADsDCgNywUs8eivFT0w3fyDoyx0YSPEDkngAUykDKH6UhzUBAPHh2F8C6NhhSxFT+jwA2DIC+Xd8z5P5stgkf5A+AAaiyPxFYaMA5AAayBodHYW85AZ/ejMHR99N54WIBUAPbUe0peIFNlRKcIySuMBAUlnY4N+AAQcrdYC+C+cBW1sHfWZgIJtPcUEX/YOPyKCfmZm5FHMhCkx09IEDiU1NFXQE8AQDYAQwX4oGpMxAF+VFbt5INtlI3oYUyUBfnxirHaK+Aa6O8EFZCwiYoz9r1qw5BODg4OJiZEQ3V7YBYfPnz4dP3CL9/eh/+4JFRWUuxfwdEREW4AgA1uIIAKUwGtWY50MAvhT59M7GACEM9uWy7fDExqt0uSfuocjoDyR9X19/fx9vc+Z5FoNubgFwAOlPnVpv5KJvS9/hQhOR0sB2MUz/BzGAow4GR0eHgqBDrk/GQ69jP5m8sAEE3VTdcimECeDqz0OyyrgoEPRIRXBAA37AV+QTYKvPud52fqQbEejPJX0trdlGPJ4+R8BC0y0MuZ+PwYOFvmOVUDgeILoutC46+v8C61QbTSYd0vQAAAAASUVORK5CYII=";
  const DEFAULT_DISPLAY_NAME = "Darcy Reed";

  const CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>' +
    "</svg>";

  const PROFILE_CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polyline points="6 9 12 15 18 9"></polyline>' +
    "</svg>";

  const CHECK_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>' +
    "</svg>";

  const AVATAR_PALETTE = [
    "#1a73e8",
    "#0b8043",
    "#e37400",
    "#8e24aa",
    "#00897b",
    "#d81b60",
  ];

  if (typeof window.__agyPatchCleanup === "function") {
    try {
      window.__agyPatchCleanup();
    } catch {}
  }

  let latestStatus = null;
  let latestUsage = null;
  let latestConfig = null;
  let latestIdentity = {
    displayName: DEFAULT_DISPLAY_NAME,
    maskNativeIdentity: true,
    avatarDataUrl: FALLBACK_AVATAR_URL,
  };
  let usageFetchedAt = 0;
  let menuOpen = false;
  let accountsTabActive = false;
  let setupDismissed = false;
  let currentAnchor = null;
  let menuError = null;
  let unsubscribeBridge = null;
  let scanScheduled = false;

  const MENU_ID = "agy-account-menu";
  const SIDEBAR_PROFILE_BAR_ID = "agy-sidebar-profile-bar";
  const CHAT_NOTE_ID = "agy-chatbar-combined-note";
  const SETTINGS_TAB_ID = "agy-settings-tab-accounts";
  const ACCOUNTS_VIEW_ID = "agy-settings-accounts-view";
  const SETTINGS_MODS_TAB_ID = "agy-settings-tab-mods";
  const MODS_VIEW_ID = "agy-settings-mods-view";
  const DEFAULT_MODS = {
    accountSwitcher: true,
    darcyIdentity: true,
    customTheme: true,
    snowEffect: true,
    onboardingBypass: true,
    instantSettings: true,
    modelPicker: false,
  };
  const MOD_DEFINITIONS = [
    {
      id: "accountSwitcher",
      title: "Antigravity Account Switcher",
      description: "Work & personal Antigravity account pool with automatic cooldown rotation.",
    },
    {
      id: "darcyIdentity",
      title: "Darcy Reed Profile Bar",
      description: "Show Darcy Reed · Ultra in the bottom-left sidebar and mask native greetings.",
    },
    {
      id: "customTheme",
      title: "Themes & Frosted Glass",
      description: "Custom color themes, frosted glass surfaces, and WebGL/canvas background shaders.",
    },
    {
      id: "snowEffect",
      title: "Holiday Snow & Frost",
      description: "Animated snow particles and composer frost cap.",
    },
    {
      id: "onboardingBypass",
      title: "Onboarding & Popup Bypass",
      description: "Skip Antigravity welcome/auth loops and auto-accept safe workspace prompts.",
    },
    {
      id: "instantSettings",
      title: "Instant Settings Injection",
      description: "Inject Settings tabs, Appearance, and profile UI immediately without idle delay.",
    },
    {
      id: "modelPicker",
      title: "External Model Picker Injection (Experimental)",
      description: "Inject ChatGPT/Claude/AI Studio models into the composer picker (off by default).",
    },
  ];
  function getModsState() {
    return { ...DEFAULT_MODS, ...(latestConfig?.mods && typeof latestConfig.mods === "object" ? latestConfig.mods : {}) };
  }
  function isModEnabled(modId) {
    return getModsState()[modId] !== false;
  }
  async function setModEnabled(modId, enabled) {
    const nextMods = { ...getModsState(), [modId]: Boolean(enabled) };
    if (latestConfig && typeof latestConfig === "object") {
      latestConfig.mods = nextMods;
    }
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      try {
        latestConfig = await window.agyAccountBridge.saveConfig({ mods: nextMods });
      } catch {}
    }
    if (modId === "customTheme" || modId === "snowEffect") {
      applyThemeToDocument(loadThemeState());
    }
    if (modId === "modelPicker" && !enabled) {
      cleanupForeignModelPicker();
    }
    lastFullWalkAt = 0;
    runDomPass(true);
  }
  function cleanupForeignModelPicker() {
    for (const el of document.querySelectorAll("[data-agy-provider-models='1'], .agy-native-picker-model-icon")) {
      el.remove();
    }
    const btns = document.querySelectorAll(
      ".surface-composer-card button[aria-haspopup='menu'], .surface-composer-card button[aria-haspopup='listbox'], [data-agy-role='composer'] button[aria-haspopup='menu'], [data-agy-role='composer'] button[aria-haspopup='listbox']"
    );
    for (const btn of btns) {
      if (!(btn instanceof HTMLElement)) continue;
      delete btn.dataset.agyCustomModelIcon;
      btn.querySelectorAll(".agy-composer-model-icon").forEach((el) => el.remove());
      btn.querySelectorAll("[data-agy-hidden-native-icon='1']").forEach((el) => {
        if (el instanceof HTMLElement || el instanceof SVGElement) {
          el.style.display = "";
          delete el.dataset.agyHiddenNativeIcon;
        }
      });
      if (btn.dataset.agyOrigModelText !== undefined) {
        const labelSpan = btn.querySelector("[data-agy-model-label='1']") || btn.querySelector("span");
        if (labelSpan) labelSpan.textContent = btn.dataset.agyOrigModelText;
        delete btn.dataset.agyOrigModelText;
      }
    }
  }
  const SETUP_BACKDROP_ID = "agy-setup-backdrop";
  const SETUP_MODAL_ID = "agy-setup-modal";
  const ADD_ACCOUNT_BACKDROP_ID = "agy-add-account-backdrop";
  const ADD_ACCOUNT_MODAL_ID = "agy-add-account-modal";
  const MODELS_BROWSER_PANEL_ID = "agy-models-browser-panel";
  const CHATGPT_USAGE_PANEL_ID = "agy-chatgpt-usage-panel";
  const CHATGPT_SELECTED_MODEL_KEY = "agy.selectedChatGptModel.v1";
  const CHATGPT_SELECTED_EFFORT_KEY = "agy.selectedChatGptEffort.v1";
  const MODEL_FAMILY_ICONS = {
    openai:
      '<svg class="agy-model-logo agy-openai-logo" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">' +
      '<path fill-rule="evenodd" clip-rule="evenodd" d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/>' +
      "</svg>",
    claude:
      '<svg class="agy-model-logo agy-claude-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" aria-hidden="true">' +
      '<path d="M8 1.8v12.4M1.8 8h12.4M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8"/>' +
      '<circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/>' +
      "</svg>",
    gemini:
      '<svg class="agy-model-logo agy-gemini-logo" viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">' +
      '<path d="M8 1.1c.48 3.65 3.25 6.42 6.9 6.9-3.65.48-6.42 3.25-6.9 6.9-.48-3.65-3.25-6.42-6.9-6.9 3.65-.48 6.42-3.25 6.9-6.9Z"/>' +
      "</svg>",
    deepseek:
      '<svg class="agy-model-logo agy-deepseek-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M2.2 9.4c0-3.1 2.4-5.4 5.6-5.4 2.8 0 4.8 1.6 5.4 3.9l1.1-.8c-.1 2.2-1.2 3.9-2.8 4.8-1.4.8-3.2 1-5 .7-2.5-.4-4.3-1.5-4.3-3.2Z"/>' +
      '<circle cx="9.6" cy="7.3" r="0.9" fill="currentColor" stroke="none"/>' +
      "</svg>",
    qwen:
      '<svg class="agy-model-logo agy-qwen-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9"/>' +
      '<path d="M8.5 8.5l4.4 4.4"/>' +
      "</svg>",
    llama:
      '<svg class="agy-model-logo agy-llama-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M5.2 4.8c-1.8 0-3.2 1.4-3.2 3.2s1.4 3.2 3.2 3.2c2.1 0 3.5-6.4 5.6-6.4 1.8 0 3.2 1.4 3.2 3.2s-1.4 3.2-3.2 3.2c-2.1 0-3.5-6.4-5.6-6.4Z"/>' +
      "</svg>",
    mistral:
      '<svg class="agy-model-logo agy-mistral-logo" viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">' +
      '<rect x="2" y="2.5" width="2.6" height="11" rx="0.5"/>' +
      '<rect x="11.4" y="2.5" width="2.6" height="11" rx="0.5"/>' +
      '<rect x="4.6" y="4.8" width="2.3" height="2.6" rx="0.4"/>' +
      '<rect x="9.1" y="4.8" width="2.3" height="2.6" rx="0.4"/>' +
      '<rect x="6.7" y="7.2" width="2.6" height="2.8" rx="0.4"/>' +
      "</svg>",
    kimi:
      '<svg class="agy-model-logo agy-kimi-logo" viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">' +
      '<path d="M10.8 2.2a5.8 5.8 0 1 0 3 10.6 4.7 4.7 0 0 1-3-10.6Z"/>' +
      '<circle cx="11.8" cy="4.4" r="1.2"/>' +
      "</svg>",
    glm:
      '<svg class="agy-model-logo agy-glm-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 3.2h10L3 12.8h10"/>' +
      "</svg>",
    grok:
      '<svg class="agy-model-logo agy-grok-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
      '<path d="M3 13L13 3M3.5 3.5l4 4M8.5 8.5l4 4"/>' +
      "</svg>",
    opencode:
      '<svg class="agy-model-logo agy-opencode-logo" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M5.4 4.2L2 8l3.4 3.8M10.6 4.2L14 8l-3.4 3.8M9.1 3.2L6.9 12.8"/>' +
      "</svg>",
  };
  const OPENAI_LOGO_SVG = MODEL_FAMILY_ICONS.openai;

  function detectModelFamily(provider = "", modelId = "", label = "") {
    const p = String(provider || "").toLowerCase();
    const hay = `${modelId || ""} ${label || ""}`.toLowerCase();
    if (/\bclaude\b|\bopus\b|\bsonnet\b|\bhaiku\b|\bfable\b|\banthropic\b/.test(hay)) return "claude";
    if (/\bgpt[- ]?[0-9]|\bo[134](?:\b|-)|\bchatgpt\b|\bopenai\b|\bastra\b|\bsol\b|\bterra\b/.test(hay)) return "openai";
    if (/\bgemini\b|\bflash\b|\bimagen\b|\bveo\b|\baistudio\b/.test(hay)) return "gemini";
    if (/\bdeepseek\b/.test(hay)) return "deepseek";
    if (/\bqwen\b/.test(hay)) return "qwen";
    if (/\bllama\b|\bmeta\b/.test(hay)) return "llama";
    if (/\bmistral\b|\bcodestral\b|\bdevstral\b|\bpixtral\b|\bmixtral\b/.test(hay)) return "mistral";
    if (/\bkimi\b|\bmoonshot\b/.test(hay)) return "kimi";
    if (/\bglm\b|\bzhipu\b/.test(hay)) return "glm";
    if (/\bgrok\b|\bxai\b/.test(hay)) return "grok";
    if (p === "chatgpt" || p === "openai") return "openai";
    if (p === "claude") return "claude";
    if (p === "aistudio" || p === "antigravity" || p === "google") return "gemini";
    if (p === "opencode") return "opencode";
    return "";
  }

  function getModelFamilyIconSvg(provider = "", modelId = "", label = "") {
    const family = detectModelFamily(provider, modelId, label);
    return (family && MODEL_FAMILY_ICONS[family]) || "";
  }
  let cachedChatGptModels = [];
  let chatGptModelsFetchedAt = 0;

  function syncThemeClass() {
    try {
      const root = document.documentElement;
      if (root.classList.contains("agy-custom-theme-active")) {
        const isLight = root.classList.contains("agy-custom-theme-light");
        root.classList.toggle("agy-theme-dark", !isLight);
        root.classList.toggle("agy-theme-light", isLight);
        return;
      }
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m) {
        const alpha = m[4] !== undefined ? Number(m[4]) : 1;
        if (alpha > 0.05) {
          const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          root.classList.toggle("agy-theme-dark", lum < 128);
          root.classList.toggle("agy-theme-light", lum >= 128);
          return;
        }
      }
      const dataTheme = String(root.getAttribute("data-theme") || "").toLowerCase();
      const isLight = root.classList.contains("light") || dataTheme === "light";
      root.classList.toggle("agy-theme-dark", !isLight);
      root.classList.toggle("agy-theme-light", isLight);
    } catch {}
  }

  function getAvatarUrl() {
    const url = latestIdentity?.avatarDataUrl || FALLBACK_AVATAR_URL;
    return url.startsWith("data:image/") ? url : null;
  }

  // ---- Transparent Compact Non-Interactive Sticker Styling ----
  function isStickerImg(img) {
    if (!(img instanceof HTMLImageElement)) return false;
    const src = img.getAttribute("src") || "";
    const alt = (img.getAttribute("alt") || "").trim().toLowerCase();
    return (
      /file_44861\d+\.gif/i.test(src) ||
      /\.gemini\/antigravity\/brain\/.*file_\d+\.gif/i.test(src) ||
      src.includes("NekoWaifu") ||
      src.includes("agentic-patches/stickers") ||
      src.includes("/stickers/") ||
      /^sticker\b/i.test(alt)
    );
  }

  function isStickerCaptionText(text, altLower) {
    const clean = String(text || "").trim().toLowerCase();
    if (!clean) return false;
    if (/^sticker\s*\d+$/.test(clean)) return true;
    if (altLower && /^sticker\b/.test(altLower) && clean === altLower) return true;
    return false;
  }

  function blockStickerInteraction(ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }

  function hideStickerCaptionsIn(container, altLower) {
    if (!container || !container.querySelectorAll) return;
    for (const el of container.querySelectorAll("figcaption, span, p, div, small")) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.querySelector("img")) continue;
      if (isStickerCaptionText(el.textContent, altLower)) {
        el.setAttribute("data-agy-sticker-caption", "1");
      }
    }
  }

  function styleSticker(img) {
    if (!isStickerImg(img)) return;
    if (img.getAttribute("data-agy-sticker") === "1") return;
    const altLower = (img.getAttribute("alt") || "").trim().toLowerCase();
    img.setAttribute("data-agy-sticker", "1");
    img.draggable = false;
    img.setAttribute("draggable", "false");
    if (img.hasAttribute("title")) img.removeAttribute("title");

    let wrap = null;
    let node = img.parentElement;
    for (let depth = 0; node && depth < 4; depth += 1) {
      if (
        node.closest &&
        (node.closest(`#${MENU_ID}`) || node.closest(`#${ACCOUNTS_VIEW_ID}`))
      ) {
        break;
      }
      const tag = node.tagName;
      const role = (node.getAttribute("role") || "").toLowerCase();
      const cls = String(node.className || "");
      const styleAttr = node.getAttribute("style") || "";
      const isMessageRoot =
        tag === "ARTICLE" ||
        cls.includes("prose") ||
        cls.includes("markdown") ||
        /message/i.test(node.getAttribute("data-testid") || "");
      if (isMessageRoot) break;

      hideStickerCaptionsIn(node, altLower);

      const isInteractiveWrap = tag === "FIGURE" || tag === "BUTTON" || tag === "A" || role === "button";
      const isSmallImgContainer =
        node.querySelectorAll("img").length === 1 &&
        (node.textContent || "").trim().length <= 40;
      if (isInteractiveWrap || (depth === 0 && isSmallImgContainer)) {
        wrap = node;
      }
      if (
        cls.includes("bg-") ||
        cls.includes("rounded") ||
        cls.includes("border") ||
        styleAttr.includes("background")
      ) {
        node.style.background = "transparent";
        node.style.backgroundColor = "transparent";
        node.style.borderColor = "transparent";
        node.style.boxShadow = "none";
      }
      node = node.parentElement;
    }

    const sibling = img.nextElementSibling;
    if (sibling instanceof HTMLElement && !sibling.querySelector("img") && isStickerCaptionText(sibling.textContent, altLower)) {
      sibling.setAttribute("data-agy-sticker-caption", "1");
    }

    if (wrap instanceof HTMLElement) {
      wrap.setAttribute("data-agy-sticker-wrap", "1");
      wrap.draggable = false;
      wrap.setAttribute("draggable", "false");
      if (wrap.dataset.agyStickerBound !== "1") {
        wrap.dataset.agyStickerBound = "1";
        wrap.addEventListener("click", blockStickerInteraction, true);
        wrap.addEventListener("dragstart", blockStickerInteraction, true);
      }
      const wrapNext = wrap.nextElementSibling;
      if (wrapNext instanceof HTMLElement && !wrapNext.querySelector("img") && isStickerCaptionText(wrapNext.textContent, altLower)) {
        wrapNext.setAttribute("data-agy-sticker-caption", "1");
      }
    }
  }

  function scanStickers(root = document) {
    if (!root || !root.querySelectorAll) return;
    const imgs = root.querySelectorAll("img:not([data-agy-sticker-checked='1'])");
    for (const img of imgs) {
      if (!(img instanceof HTMLImageElement)) continue;
      img.dataset.agyStickerChecked = "1";
      styleSticker(img);
    }
  }

  // ---- Formatting & Avatar Helpers ----
  function avatarColorFor(text) {
    let hash = 0;
    const s = String(text || "?");
    for (let i = 0; i < s.length; i += 1) {
      hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    }
    return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  }

  function formatCooldown(sec) {
    if (!sec || sec <= 0) return "";
    if (sec < 60) return `${sec}s`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }

  function formatPct(frac) {
    if (typeof frac !== "number" || !Number.isFinite(frac)) return "--";
    return `${Math.max(0, Math.min(100, Math.round(frac * 100)))}%`;
  }

  // ---- Bridge Data Loading ----
  async function refreshStatus() {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getStatus !== "function") return null;
    try {
      latestStatus = await bridge.getStatus();
      return latestStatus;
    } catch {
      return null;
    }
  }

  async function refreshConfigAndIdentity() {
    const bridge = window.agyAccountBridge;
    if (!bridge) return;
    if (typeof bridge.getConfig === "function") {
      try {
        latestConfig = await bridge.getConfig();
      } catch {}
    }
    if (typeof bridge.getIdentity === "function") {
      try {
        const id = await bridge.getIdentity();
        if (id && typeof id === "object") {
          latestIdentity = {
            displayName: id.displayName || DEFAULT_DISPLAY_NAME,
            maskNativeIdentity: id.maskNativeIdentity !== false,
            avatarDataUrl: id.avatarDataUrl || FALLBACK_AVATAR_URL,
          };
        }
      } catch {}
    }
  }

  async function refreshUsage(force = false) {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getUsage !== "function") return null;
    if (!force && latestUsage && Date.now() - usageFetchedAt < 45_000) {
      return latestUsage;
    }
    try {
      latestUsage = await bridge.getUsage({ force });
      usageFetchedAt = Date.now();
      return latestUsage;
    } catch {
      return latestUsage;
    }
  }

  // ---- Native Google Account Row Detection & Darcy Reed Mask ----
  function getEmailSet(status) {
    const set = new Set();
    if (status?.activeEmail) set.add(status.activeEmail.toLowerCase());
    for (const p of status?.profiles || []) {
      if (p.email) set.add(String(p.email).toLowerCase());
    }
    return set;
  }

  const SKIP_WALK_TAGS = new Set([
    "PRE",
    "CODE",
    "TEXTAREA",
    "INPUT",
    "SVG",
    "CANVAS",
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
  ]);

  function isExcludedWalkContainer(el, skipMessages) {
    if (SKIP_WALK_TAGS.has(el.tagName)) return true;
    const id = el.id;
    if (
      id &&
      (id === MENU_ID ||
        id === SIDEBAR_PROFILE_BAR_ID ||
        id === CHAT_NOTE_ID ||
        id === ACCOUNTS_VIEW_ID ||
        id === APPEARANCE_PANEL_ID ||
        id === MODELS_BROWSER_PANEL_ID ||
        id === SETUP_BACKDROP_ID ||
        id === ADD_ACCOUNT_BACKDROP_ID ||
        id === "agy-fx-bg-host")
    ) {
      return true;
    }
    const tid = el.getAttribute("data-testid");
    if (tid) {
      if (tid === "holiday-snow-overlay" || tid === "holiday-frost-overlay") return true;
      if (skipMessages && /message/i.test(tid)) return true;
    }
    if (skipMessages) {
      if (el.getAttribute("contenteditable") === "true") return true;
      const cls = typeof el.className === "string" ? el.className : "";
      if (cls && (cls.includes("markdown") || cls.includes("prose") || cls.includes("Markdown") || cls.includes("Prose"))) {
        return true;
      }
    }
    return false;
  }

  function findNativeAccountAnchor(status) {
    const candidateEmails = getEmailSet(status);
    const displayNameLower = (latestIdentity?.displayName || DEFAULT_DISPLAY_NAME).toLowerCase();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (!(n instanceof HTMLElement)) return NodeFilter.FILTER_SKIP;
        return isExcludedWalkContainer(n, true) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let bestAnchor = null;
    let bestScore = -1;
    let node;

    while ((node = walker.nextNode())) {
      if (node.children.length > 6) continue;

      const orig = node.dataset?.agyOrigText || node.dataset?.agyOrigName;
      const text = (orig || node.textContent || "").trim();
      if (!text || text.length > 160) continue;
      const lower = text.toLowerCase();

      let matched =
        lower === displayNameLower ||
        node.dataset?.agyMaskedEmail === "1" ||
        node.dataset?.agyMaskedName === "1";
      if (!matched) {
        for (const email of candidateEmails) {
          if (lower.includes(email)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) continue;

      const card =
        node.closest("[role='button'], button, .settings-row, .account-row, [class*='account'], [class*='Account']") ||
        node;

      if (card.closest(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, pre, code`)) continue;
      const cardRect = card.getBoundingClientRect();
      if (cardRect.width < 80 || cardRect.height < 20 || cardRect.height > 120) continue;

      let score = 10;
      if (status?.activeEmail && lower.includes(status.activeEmail.toLowerCase())) score += 20;
      if (node.dataset?.agyMaskedEmail === "1") score += 20;
      if (card.closest("[class*='setting' i], [aria-label*='setting' i], [data-testid*='account' i]")) {
        score += 15;
      }
      if (text.length < 72) score += 5;

      if (score > bestScore) {
        bestScore = score;
        bestAnchor = card;
      }
    }

    return bestAnchor;
  }

  function applyIdentityMask(anchor) {
    if (!anchor) return;
    const shouldMask = latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const avatarUrl = getAvatarUrl();
    const candidateEmails = getEmailSet(latestStatus);

    let emailEntry = null;
    let nameEntry = null;

    const textWalker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
    let txtNode;
    while ((txtNode = textWalker.nextNode())) {
      const parent = txtNode.parentElement;
      if (!parent || parent.closest(".agy-native-chevron")) continue;
      const val = (txtNode.nodeValue || "").trim();
      if (!val && parent.dataset?.agyMaskedEmail !== "1") continue;
      const orig = (parent.dataset?.agyOrigText || val).trim();
      const lower = orig.toLowerCase();

      let isEmail = parent.dataset?.agyMaskedEmail === "1";
      if (!isEmail) {
        for (const email of candidateEmails) {
          if (lower === email || lower.includes(email)) {
            isEmail = true;
            break;
          }
        }
      }
      if (!isEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(orig)) {
        isEmail = true;
      }

      if (isEmail && !emailEntry) {
        emailEntry = { txtNode, parent };
      } else if (!isEmail && !nameEntry && !/^(sign\s*out|manage)$/i.test(orig) && orig.length > 1) {
        nameEntry = { txtNode, parent };
      }
    }

    if (shouldMask) {
      anchor.setAttribute("data-agy-single-line", "1");
      if (nameEntry) {
        if (!nameEntry.parent.dataset.agyOrigName) {
          nameEntry.parent.dataset.agyOrigName = nameEntry.txtNode.nodeValue;
          nameEntry.parent.dataset.agyMaskedName = "1";
        }
        nameEntry.parent.setAttribute("data-agy-name-el", "1");
        if (nameEntry.txtNode.nodeValue !== displayName) {
          nameEntry.txtNode.nodeValue = displayName;
        }
        if (nameEntry.parent.parentElement && nameEntry.parent.parentElement !== anchor) {
          nameEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
        }
        if (emailEntry) {
          if (!emailEntry.parent.dataset.agyOrigText) {
            emailEntry.parent.dataset.agyOrigText = emailEntry.txtNode.nodeValue;
            emailEntry.parent.dataset.agyMaskedEmail = "1";
          }
          emailEntry.parent.style.display = "none";
          if (emailEntry.parent.parentElement && emailEntry.parent.parentElement !== anchor) {
            emailEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
          }
        }
      } else if (emailEntry) {
        if (!emailEntry.parent.dataset.agyOrigText) {
          emailEntry.parent.dataset.agyOrigText = emailEntry.txtNode.nodeValue;
          emailEntry.parent.dataset.agyMaskedEmail = "1";
        }
        emailEntry.parent.setAttribute("data-agy-name-el", "1");
        emailEntry.parent.style.display = "";
        if (emailEntry.txtNode.nodeValue !== displayName) {
          emailEntry.txtNode.nodeValue = displayName;
        }
        if (emailEntry.parent.parentElement && emailEntry.parent.parentElement !== anchor) {
          emailEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
        }
      }
    } else {
      anchor.removeAttribute("data-agy-single-line");
      for (const el of anchor.querySelectorAll("[data-agy-text-col='1']")) {
        el.removeAttribute("data-agy-text-col");
      }
      for (const el of anchor.querySelectorAll("[data-agy-name-el='1']")) {
        el.removeAttribute("data-agy-name-el");
      }
      if (nameEntry && nameEntry.parent.dataset.agyOrigName) {
        nameEntry.txtNode.nodeValue = nameEntry.parent.dataset.agyOrigName;
        delete nameEntry.parent.dataset.agyOrigName;
        delete nameEntry.parent.dataset.agyMaskedName;
      }
      if (emailEntry && emailEntry.parent.dataset.agyOrigText) {
        emailEntry.txtNode.nodeValue = emailEntry.parent.dataset.agyOrigText;
        emailEntry.parent.style.display = "";
        delete emailEntry.parent.dataset.agyOrigText;
        delete emailEntry.parent.dataset.agyMaskedEmail;
      }
    }

    // Apply vibeOS cat avatar in the native account row.
    const existingImg = anchor.querySelector("img:not(.agy-darcy-inline-avatar)");
    const inlineImg = anchor.querySelector(".agy-darcy-inline-avatar");
    if (shouldMask && avatarUrl) {
      if (existingImg) {
        if (!existingImg.dataset.agyOrigSrc) {
          existingImg.dataset.agyOrigSrc = existingImg.getAttribute("src") || "";
        }
        if (existingImg.getAttribute("src") !== avatarUrl) {
          existingImg.setAttribute("src", avatarUrl);
          existingImg.style.borderRadius = "50%";
          existingImg.style.objectFit = "cover";
        }
        if (inlineImg) inlineImg.remove();
      } else if (!inlineImg) {
        const av = document.createElement("img");
        av.className = "agy-darcy-inline-avatar";
        av.src = avatarUrl;
        av.alt = displayName;
        anchor.prepend(av);
      }
    } else {
      if (existingImg && existingImg.dataset.agyOrigSrc) {
        existingImg.setAttribute("src", existingImg.dataset.agyOrigSrc);
        delete existingImg.dataset.agyOrigSrc;
      }
      if (inlineImg) inlineImg.remove();
    }
  }

  const GREETING_NON_NAMES = new Set([
    "there",
    "everyone",
    "team",
    "world",
    "antigravity",
    "user",
    "all",
    "folks",
    "again",
    "home",
    "to",
  ]);
  const GREETING_RE =
    /^(Hey|Hi|Hello|Good\s+(?:morning|afternoon|evening)|Welcome(?:\s+back)?)(,?\s+)([A-Z][a-zA-Z'-]{1,24})([,!?.]?.*)$/;

  function maskNativeGreetings() {
    if (!document.body) return;
    const shouldMask = latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const firstName = String(displayName).trim().split(/\s+/)[0] || "Darcy";

    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(n) {
          if (n.nodeType === Node.ELEMENT_NODE) {
            return isExcludedWalkContainer(n, true) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );
    let txtNode;
    while ((txtNode = walker.nextNode())) {
      const parent = txtNode.parentElement;
      if (!parent) continue;
      if (!shouldMask) {
        if (parent.dataset?.agyOrigGreeting) {
          txtNode.nodeValue = parent.dataset.agyOrigGreeting;
          delete parent.dataset.agyOrigGreeting;
        }
        continue;
      }
      const raw = txtNode.nodeValue || "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 140) continue;
      const m = trimmed.match(GREETING_RE);
      if (!m) continue;
      const [, prefix, sep, foundName, tail] = m;
      if (foundName.toLowerCase() === firstName.toLowerCase()) continue;
      if (GREETING_NON_NAMES.has(foundName.toLowerCase())) continue;
      if (!parent.dataset.agyOrigGreeting) {
        parent.dataset.agyOrigGreeting = raw;
      }
      const leadingWs = raw.slice(0, raw.indexOf(trimmed));
      const trailingWs = raw.slice(raw.indexOf(trimmed) + trimmed.length);
      txtNode.nodeValue = `${leadingWs}${prefix}${sep}${firstName}${tail}${trailingWs}`;
    }
  }

  function decorateAnchor(anchor) {
    if (!anchor) return;
    if (currentAnchor && currentAnchor !== anchor) {
      cleanupAnchor(currentAnchor);
    }
    currentAnchor = anchor;
    if (anchor.getAttribute("data-agy-account-anchor") !== "1") {
      anchor.setAttribute("data-agy-account-anchor", "1");
      anchor.setAttribute("aria-haspopup", "menu");
      anchor.setAttribute("aria-expanded", menuOpen ? "true" : "false");
      if (!anchor.matches("button, a, [tabindex]")) {
        anchor.setAttribute("tabindex", "0");
      }
      anchor.addEventListener("click", onAnchorClick);
      anchor.addEventListener("keydown", onAnchorKeyDown);
    }

    applyIdentityMask(anchor);

    if (!anchor.querySelector("svg") && !anchor.querySelector(".agy-native-chevron")) {
      const chev = document.createElement("span");
      chev.className = "agy-native-chevron";
      chev.setAttribute("aria-hidden", "true");
      chev.innerHTML = CHEVRON_SVG;
      anchor.appendChild(chev);
    }
  }

  function cleanupAnchor(anchor) {
    if (!anchor) return;
    if (anchor.id === SIDEBAR_PROFILE_BAR_ID) {
      anchor.setAttribute("aria-expanded", "false");
      return;
    }
    anchor.removeAttribute("data-agy-account-anchor");
    anchor.removeAttribute("data-agy-single-line");
    anchor.removeAttribute("aria-haspopup");
    anchor.removeAttribute("aria-expanded");
    anchor.removeEventListener("click", onAnchorClick);
    anchor.removeEventListener("keydown", onAnchorKeyDown);
    for (const el of anchor.querySelectorAll("[data-agy-text-col='1']")) {
      el.removeAttribute("data-agy-text-col");
    }
    for (const el of anchor.querySelectorAll("[data-agy-name-el='1']")) {
      el.removeAttribute("data-agy-name-el");
    }
    for (const el of anchor.querySelectorAll("[data-agy-masked-email='1']")) {
      el.style.display = "";
    }
    const chev = anchor.querySelector(".agy-native-chevron");
    if (chev) chev.remove();
    const av = anchor.querySelector(".agy-darcy-inline-avatar");
    if (av) av.remove();
  }

  function onAnchorClick(ev) {
    if (!currentAnchor) return;
    const btn = ev.target instanceof Element ? ev.target.closest("button") : null;
    if (btn && btn !== currentAnchor && /sign\s*out/i.test(btn.textContent || "")) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    toggleMenu();
  }

  function onAnchorKeyDown(ev) {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      ev.stopPropagation();
      toggleMenu();
    } else if (ev.key === "Escape" && menuOpen) {
      closeMenu();
    }
  }

  // ---- Material 3 Quick Account Switcher Menu ----
  function getOrCreateMenu() {
    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement("div");
      menu.id = MENU_ID;
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      document.body.appendChild(menu);
    }
    return menu;
  }

  function positionMenu(menu, anchor) {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.min(440, Math.max(340, rect.width));
    menu.style.minWidth = `${Math.round(width)}px`;

    menu.hidden = false;
    const mRect = menu.getBoundingClientRect();

    let left = Math.min(rect.left, vw - mRect.width - 12);
    left = Math.max(12, left);
    let top = rect.bottom + 6;
    if (anchor.id === SIDEBAR_PROFILE_BAR_ID) {
      top = Math.max(12, rect.top - mRect.height - 6);
    } else if (top + mRect.height > vh - 12 && rect.top - mRect.height - 6 > 12) {
      top = rect.top - mRect.height - 6;
    }
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(Math.max(12, top))}px`;
  }

  const EMAIL_TEXT_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

  function maskSettingsDialogIdentity() {
    if (!document.body) return;
    const dialogs = document.querySelectorAll("[role='dialog'], [role='alertdialog']");
    if (!dialogs.length) return;
    const shouldMask = latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const candidateEmails = getEmailSet(latestStatus);

    for (const dlg of dialogs) {
      if (!(dlg instanceof HTMLElement)) continue;
      if (
        dlg.id === SETUP_MODAL_ID ||
        dlg.id === ADD_ACCOUNT_MODAL_ID ||
        dlg.closest(`#${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}`)
      ) {
        continue;
      }

      const maskedCards = new Set();
      const walker = document.createTreeWalker(
        dlg,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode(n) {
            if (n.nodeType === Node.ELEMENT_NODE) {
              return isExcludedWalkContainer(n, false) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
            }
            return NodeFilter.FILTER_ACCEPT;
          },
        }
      );
      const emailNodes = [];
      let txtNode;
      while ((txtNode = walker.nextNode())) {
        const parent = txtNode.parentElement;
        if (!parent) continue;
        if (!shouldMask) {
          if (parent.dataset?.agyOrigDialogEmail !== undefined) {
            txtNode.nodeValue = parent.dataset.agyOrigDialogEmail;
            parent.style.display = "";
            delete parent.dataset.agyOrigDialogEmail;
            delete parent.dataset.agyMaskedDialogEmail;
          }
          continue;
        }

        const raw = txtNode.nodeValue || "";
        const trimmed = raw.trim();
        if (!trimmed || trimmed.length > 200) continue;
        const lower = trimmed.toLowerCase();
        let hasEmail = EMAIL_TEXT_RE.test(trimmed);
        EMAIL_TEXT_RE.lastIndex = 0;
        if (!hasEmail) {
          for (const email of candidateEmails) {
            if (lower.includes(email)) {
              hasEmail = true;
              break;
            }
          }
        }
        if (hasEmail) {
          emailNodes.push({ txtNode, parent, trimmed });
        }
      }

      if (!shouldMask) continue;

      for (const item of emailNodes) {
        const { txtNode: node, parent, trimmed } = item;
        const card = parent.closest(
          "[role='button'], button, .settings-row, .account-row, [class*='account' i], [data-testid*='account' i]"
        );
        if (card instanceof HTMLElement && !maskedCards.has(card) && card !== dlg) {
          maskedCards.add(card);
          applyIdentityMask(card);
        }
        // If still visible and still contains an email address, mask or hide it cleanly.
        const currentVal = (node.nodeValue || "").trim();
        if (!currentVal || parent.style.display === "none") continue;
        EMAIL_TEXT_RE.lastIndex = 0;
        const stillHasEmail =
          EMAIL_TEXT_RE.test(currentVal) ||
          Array.from(candidateEmails).some((e) => currentVal.toLowerCase().includes(e));
        EMAIL_TEXT_RE.lastIndex = 0;
        if (!stillHasEmail) continue;

        if (parent.dataset.agyOrigDialogEmail === undefined) {
          parent.dataset.agyOrigDialogEmail = node.nodeValue || "";
        }
        parent.dataset.agyMaskedDialogEmail = "1";
        const isPureEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
        const nearbyHasName = Boolean(
          card &&
            card.querySelector("[data-agy-name-el='1']") &&
            parent.getAttribute("data-agy-name-el") !== "1"
        );
        if (isPureEmail && nearbyHasName) {
          parent.style.display = "none";
        } else {
          let replaced = (node.nodeValue || "").replace(EMAIL_TEXT_RE, displayName);
          for (const email of candidateEmails) {
            if (email && replaced.toLowerCase().includes(email)) {
              replaced = replaced.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), displayName);
            }
          }
          node.nodeValue = replaced;
        }
      }
    }
  }

  // ---- Main Sidebar Bottom-Left Claude 1:1 Profile Bar (below Settings and SSH: devbox) ----
  function findMainSidebarFooterTarget() {
    if (!document.body) return null;
    const vh = window.innerHeight || 800;
    const candidates = document.querySelectorAll("button, a, [role='button']");
    let settingsBtn = null;
    let settingsBottom = -1;
    let sshBtn = null;
    let sshBottom = -1;

    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      // Cheap text/role check first to avoid forcing layout via getBoundingClientRect on every button.
      const isSshRole = el.dataset?.agyRole === "ssh-pill";
      const txt = isSshRole ? "" : (el.textContent || "").replace(/\s+/g, " ").trim();
      const aria = isSshRole ? "" : (el.getAttribute("aria-label") || "").trim();
      const isSettings = !isSshRole && (/^settings$/i.test(txt) || /^settings$/i.test(aria));
      const isSsh = isSshRole || (/^ssh:\s*\S+/i.test(txt) && txt.length <= 48);
      if (!isSettings && !isSsh) continue;
      if (
        el.closest(
          `[role='dialog'], [data-modal-shell], #${MENU_ID}, #${SIDEBAR_PROFILE_BAR_ID}, #${ACCOUNTS_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${MODELS_BROWSER_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}`
        )
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 16 || rect.height > 80) continue;
      if (rect.left < 0 || rect.right > 420) continue;
      if (rect.top < vh * 0.45) continue;

      if (isSettings) {
        if (rect.bottom > settingsBottom) {
          settingsBottom = rect.bottom;
          settingsBtn = el;
        }
      } else {
        if (rect.bottom > sshBottom) {
          sshBottom = rect.bottom;
          sshBtn = el;
        }
      }
    }

    // Prefer the lowermost footer control (typically SSH: devbox, or Settings)
    // so the profile bar sits at the very bottom below both.
    const anchorEl =
      sshBtn && settingsBtn
        ? sshBottom >= settingsBottom
          ? sshBtn
          : settingsBtn
        : sshBtn || settingsBtn;
    if (!anchorEl || !anchorEl.parentElement) return null;

    // Walk out of horizontal footer rows or tight single-child wrappers so the bar
    // appends full-width at the very bottom of the sidebar footer column.
    let target = anchorEl;
    for (let depth = 0; depth < 5 && target.parentElement && target.parentElement !== document.body; depth += 1) {
      const parent = target.parentElement;
      const pStyle = getComputedStyle(parent);
      const pRect = parent.getBoundingClientRect();
      const isRow =
        (pStyle.display.includes("flex") && pStyle.flexDirection.startsWith("row")) ||
        (pStyle.display.includes("grid") && pRect.height <= 56);
      const isTightWrapper = parent.children.length === 1 && pRect.height <= 56 && pRect.width <= 420;
      if (isRow || isTightWrapper) {
        target = parent;
        continue;
      }
      break;
    }

    if (!target.parentElement || target.parentElement === document.body) return null;
    return { parent: target.parentElement };
  }

  function updateSidebarProfileBarContent(bar) {
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const avatarUrl = getAvatarUrl();
    const img = bar.querySelector(".agy-sidebar-profile-avatar");
    if (img instanceof HTMLImageElement && avatarUrl && img.getAttribute("src") !== avatarUrl) {
      img.src = avatarUrl;
    }
    const nameEl = bar.querySelector(".agy-sidebar-profile-name");
    if (nameEl && nameEl.textContent !== displayName) {
      nameEl.textContent = displayName;
    }
    bar.setAttribute("aria-label", `${displayName} · Ultra account menu`);
    bar.setAttribute("aria-expanded", menuOpen && currentAnchor === bar ? "true" : "false");
  }

  function buildSidebarProfileBar() {
    const bar = document.createElement("button");
    bar.type = "button";
    bar.id = SIDEBAR_PROFILE_BAR_ID;
    bar.setAttribute("aria-haspopup", "menu");
    bar.setAttribute("aria-expanded", "false");

    const left = document.createElement("span");
    left.className = "agy-sidebar-profile-left";

    const avatarUrl = getAvatarUrl();
    if (avatarUrl) {
      const img = document.createElement("img");
      img.className = "agy-sidebar-profile-avatar";
      img.src = avatarUrl;
      img.alt = "";
      left.appendChild(img);
    }

    const textWrap = document.createElement("span");
    textWrap.className = "agy-sidebar-profile-text";

    const nameEl = document.createElement("span");
    nameEl.className = "agy-sidebar-profile-name";
    nameEl.textContent = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    textWrap.appendChild(nameEl);

    const planEl = document.createElement("span");
    planEl.className = "agy-sidebar-profile-plan";
    planEl.textContent = "\u00b7 Ultra";
    textWrap.appendChild(planEl);

    const chev = document.createElement("span");
    chev.className = "agy-sidebar-profile-chevron";
    chev.setAttribute("aria-hidden", "true");
    chev.innerHTML = PROFILE_CHEVRON_SVG;

    left.appendChild(textWrap);
    left.appendChild(chev);
    bar.appendChild(left);

    bar.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (menuOpen && currentAnchor === bar) {
        closeMenu();
        return;
      }
      if (currentAnchor && currentAnchor !== bar) {
        currentAnchor.setAttribute("aria-expanded", "false");
      }
      currentAnchor = bar;
      if (menuOpen) {
        bar.setAttribute("aria-expanded", "true");
        renderMenu();
      } else {
        toggleMenu();
      }
    });

    bar.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && menuOpen) {
        closeMenu();
      }
    });

    updateSidebarProfileBarContent(bar);
    return bar;
  }

  function ensureSidebarProfileBar() {
    let bar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
    if (bar && bar.isConnected && bar.nextElementSibling === null) {
      updateSidebarProfileBarContent(bar);
      return;
    }
    const target = findMainSidebarFooterTarget();
    if (!target) return;
    if (!bar) {
      bar = buildSidebarProfileBar();
      target.parent.appendChild(bar);
      return;
    }
    if (bar.parentElement !== target.parent || bar.nextElementSibling !== null) {
      target.parent.appendChild(bar);
    }
    updateSidebarProfileBarContent(bar);
  }

  function buildProfileAvatarEl(profile, fallbackLabel) {
    const avatar = document.createElement("span");
    avatar.className = "agy-m3-avatar";
    avatar.style.backgroundColor = avatarColorFor(fallbackLabel);
    avatar.textContent = fallbackLabel.charAt(0).toUpperCase();
    return avatar;
  }

  function getPooledStats() {
    const profiles = latestStatus?.profiles || [];
    const pooled = profiles.filter((p) => p.hasCredentials && p.inPool !== false);
    const buckets = latestUsage?.mergedGroups?.[0]?.buckets;
    let pooledFrac = null;
    if (Array.isArray(buckets) && buckets.length > 0 && typeof buckets[0].combinedRemainingFraction === "number") {
      pooledFrac = Math.max(0, Math.min(1, buckets[0].combinedRemainingFraction));
    }
    return {
      poolCount: pooled.length,
      pooledFrac,
      pooledPctText: pooledFrac !== null ? formatPct(pooledFrac) : "--",
    };
  }

  function formatResetShort(isoTime) {
    if (!isoTime) return "";
    const targetMs = Date.parse(isoTime);
    if (!Number.isFinite(targetMs)) return "";
    const totalMinutes = Math.floor(Math.max(0, targetMs - Date.now()) / 60_000);
    if (totalMinutes < 1) return "<1m";
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
  }

  function getProfileQuotaLine(profileName) {
    const accounts = latestUsage?.accounts;
    if (Array.isArray(accounts)) {
      const acct = accounts.find((a) => a && a.name === profileName);
      if (acct && Array.isArray(acct.groups) && acct.groups.length > 0) {
        const parts = [];
        for (const g of acct.groups) {
          const shortName = (g.displayName || "").toLowerCase().includes("gemini")
            ? "Gemini"
            : (g.displayName || "").toLowerCase().includes("claude")
              ? "Claude"
              : (g.displayName || "").split(/\s+/)[0] || "Quota";
          const buckets = Array.isArray(g.buckets) ? g.buckets : [];
          const weekly = buckets.find((b) => b.window === "weekly") || buckets[0];
          if (!weekly) continue;
          const pct = formatPct(typeof weekly.remainingFraction === "number" ? weekly.remainingFraction : 1);
          const rt = formatResetShort(weekly.resetTime);
          parts.push(rt ? `${shortName} ${pct} (${rt})` : `${shortName} ${pct}`);
        }
        if (parts.length > 0) return parts.join(" · ");
      }
    }
    const gptUsage = getChatGptUsageFromSnapshot();
    const matchedProfile = (latestStatus?.profiles || []).find((p) => p && p.name === profileName);
    if (gptUsage && matchedProfile && getProfileProviderId(matchedProfile) === "chatgpt") {
      const parts = [];
      if (gptUsage.plan) parts.push(gptUsage.plan);
      if (gptUsage.buckets.length > 0) {
        const b = gptUsage.buckets[0];
        const pct = typeof b.remainingFraction === "number" ? formatPct(b.remainingFraction) : b.remainingText || "";
        const rt = formatResetShort(b.resetTime);
        if (pct) parts.push(rt ? `${b.label} ${pct} (${rt})` : `${b.label} ${pct}`);
      }
      return parts.join(" · ");
    }
    return "";
  }

  function formatModelDisplayName(raw) {
    let text = String(raw || "").trim();
    if (!text) return "";
    let prev = "";
    while (text !== prev) {
      prev = text;
      text = text
        .replace(/^\s*\[[^\]]+\]\s*/i, "")
        .replace(/^(?:models|openai|anthropic|google|chatgpt|claude|aistudio|opencode|antigravity|gemini|vertex|openrouter)\s*[:/]\s*/i, "")
        .trim();
    }
    if (/^gpt-[a-z0-9.-]+$/i.test(text)) {
      const parts = text.split("-");
      const head = parts[0].toUpperCase() + (parts[1] ? `-${parts[1]}` : "");
      const tail = parts.slice(2).map((p) => p.charAt(0).toUpperCase() + p.slice(1));
      return [head, ...tail].join(" ");
    }
    return text || String(raw || "").trim();
  }

  function normalizeChatGptModelList(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      if (!item) continue;
      const id = typeof item === "string" ? item.trim() : String(item.id || item.slug || item.model || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const label = formatModelDisplayName(
        typeof item === "string" ? id : item.label || item.title || item.displayName || item.name || id
      );
      const thinkingEfforts = Array.isArray(item?.thinkingEfforts)
        ? item.thinkingEfforts.filter((effort) => effort && typeof effort.id === "string")
        : [];
      out.push({ id, label, thinkingEfforts });
    }
    return out;
  }

  function getChatGptModelsFromSnapshot() {
    // Prefer the freshly fetched catalog. Quota snapshots can lag behind it by days.
    if (cachedChatGptModels.length && chatGptModelsFetchedAt && Date.now() - chatGptModelsFetchedAt < 300_000) {
      return cachedChatGptModels;
    }
    const fromUsage = normalizeChatGptModelList(latestUsage?.chatgptModels || latestUsage?.chatgptUsage?.models);
    if (fromUsage.length > 0) return fromUsage;
    const fromStatus = normalizeChatGptModelList(latestStatus?.chatgptModels);
    if (fromStatus.length > 0) return fromStatus;
    return cachedChatGptModels;
  }

  function getChatGptUsageFromSnapshot() {
    const raw = latestUsage?.chatgptUsage || latestStatus?.chatgptUsage || null;
    if (!raw || typeof raw !== "object") return null;
    const plan = String(raw.plan || raw.planType || raw.tier || "").trim();
    const rawBuckets = Array.isArray(raw.buckets)
      ? raw.buckets
      : Array.isArray(raw.limits)
        ? raw.limits
        : [];
    const buckets = [];
    for (const b of rawBuckets) {
      if (!b || typeof b !== "object") continue;
      const label = formatModelDisplayName(b.label || b.name || b.model || b.window || "ChatGPT") || "ChatGPT";
      let remainingFraction = null;
      if (typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)) {
        remainingFraction = Math.max(0, Math.min(1, b.remainingFraction));
      } else if (typeof b.remaining === "number" && typeof b.limit === "number" && b.limit > 0) {
        remainingFraction = Math.max(0, Math.min(1, b.remaining / b.limit));
      } else if (typeof b.used === "number" && typeof b.limit === "number" && b.limit > 0) {
        remainingFraction = Math.max(0, Math.min(1, (b.limit - b.used) / b.limit));
      }
      const remainingText =
        typeof b.remaining === "number" && typeof b.limit === "number"
          ? `${b.remaining}/${b.limit}`
          : remainingFraction !== null
            ? formatPct(remainingFraction)
            : "";
      buckets.push({
        label,
        remainingFraction,
        remainingText,
        resetTime: b.resetTime || b.resetsAt || b.resetAt || "",
      });
    }
    return { plan, buckets };
  }

  function getSelectedChatGptModel() {
    try {
      const saved = window.localStorage?.getItem(CHATGPT_SELECTED_MODEL_KEY);
      if (saved) return saved;
    } catch {}
    return String(latestConfig?.chatgpt?.model || "").trim();
  }

  function getSelectedChatGptEffort() {
    try {
      const saved = window.localStorage?.getItem(CHATGPT_SELECTED_EFFORT_KEY);
      if (saved) return saved;
    } catch {}
    return String(latestConfig?.chatgpt?.thinkingEffort || "").trim();
  }

  function selectChatGptEffort(effort) {
    try {
      if (effort) window.localStorage?.setItem(CHATGPT_SELECTED_EFFORT_KEY, effort);
      else window.localStorage?.removeItem(CHATGPT_SELECTED_EFFORT_KEY);
    } catch {}
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(window.agyAccountBridge.saveConfig({
        chatgpt: { thinkingEffort: effort || "" },
      })).catch(() => {});
    }
  }

  function selectChatGptModel(modelId) {
    if (!modelId) return;
    try {
      window.localStorage?.setItem(CHATGPT_SELECTED_MODEL_KEY, modelId);
    } catch {}
    const selected = getChatGptModelsFromSnapshot().find((model) => model.id === modelId);
    const currentEffort = getSelectedChatGptEffort();
    const allowedEfforts = selected?.thinkingEfforts?.map((effort) => effort.id) || [];
    const thinkingEffort = allowedEfforts.includes(currentEffort) ? currentEffort : allowedEfforts[0] || "";
    try {
      if (thinkingEffort) window.localStorage?.setItem(CHATGPT_SELECTED_EFFORT_KEY, thinkingEffort);
      else window.localStorage?.removeItem(CHATGPT_SELECTED_EFFORT_KEY);
    } catch {}
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(window.agyAccountBridge.saveConfig({
        chatgpt: { model: modelId, thinkingEffort },
      })).catch(() => {});
    }
  }

  function refreshChatGptModelsIfNeeded() {
    if (!latestUsage && typeof window.agyAccountBridge?.getUsage === "function") {
      void refreshUsage(false).then(() => {
        scheduleDomScan();
      });
    }
    if (getChatGptModelsFromSnapshot().length > 0 && Date.now() - chatGptModelsFetchedAt < 60_000) return;
    const hasChatGpt = (latestStatus?.profiles || []).some(
      (p) => p && p.hasCredentials && getProfileProviderId(p) === "chatgpt"
    );
    if (!hasChatGpt) return;
    const fetcher = window.agyAccountBridge?.listProviderModels;
    if (typeof fetcher !== "function") return;
    chatGptModelsFetchedAt = Date.now();
    void Promise.resolve(fetcher("chatgpt"))
      .then((res) => {
        const list = normalizeProviderModels(res);
        if (list.length > 0) {
          cachedChatGptModels = list;
          scheduleDomScan();
        }
      })
      .catch(() => {});
  }

  // Providers whose models/usage we surface in the composer picker and usage
  // panel. Antigravity's own models stay in its native picker, so it is only
  // listed for usage, not model injection.
  const PICKER_PROVIDER_META = [
    { id: "chatgpt", label: "ChatGPT", cfgKey: "chatgpt" },
    { id: "claude", label: "Claude", cfgKey: "claudeDesktop" },
    { id: "aistudio", label: "AI Studio", cfgKey: "aiStudio" },
    { id: "opencode", label: "OpenCode", cfgKey: "opencode" },
  ];
  let cachedProviderModels = {};
  let providerModelsFetchedAt = 0;

  function providerCfgKey(provider) {
    return provider === "claude" ? "claudeDesktop" : provider === "aistudio" ? "aiStudio" : provider;
  }
  function providerModelStorageKey(provider) {
    return provider === "chatgpt" ? CHATGPT_SELECTED_MODEL_KEY : `agy.selected.${provider}.model.v1`;
  }
  function providerEffortStorageKey(provider) {
    return provider === "chatgpt" ? CHATGPT_SELECTED_EFFORT_KEY : `agy.selected.${provider}.effort.v1`;
  }

  function refreshProviderModelsIfNeeded() {
    if (
      providerModelsFetchedAt &&
      Date.now() - providerModelsFetchedAt < 60_000 &&
      Object.keys(cachedProviderModels).length > 0
    ) {
      return;
    }
    const unified = window.agyAccountBridge?.listUnifiedModels;
    if (typeof unified !== "function") {
      refreshChatGptModelsIfNeeded();
      return;
    }
    providerModelsFetchedAt = Date.now();
    void Promise.resolve(unified("all"))
      .then((res) => {
        const providers = res?.providers || {};
        const next = {};
        for (const meta of PICKER_PROVIDER_META) {
          const entry = providers[meta.id];
          const list = normalizeProviderModels(entry || []);
          if (list.length > 0) next[meta.id] = list;
        }
        if (Array.isArray(next.chatgpt) && next.chatgpt.length > 0) {
          cachedChatGptModels = next.chatgpt;
          chatGptModelsFetchedAt = Date.now();
        }
        cachedProviderModels = next;
        if (!Array.isArray(next.chatgpt) || next.chatgpt.length === 0) {
          refreshChatGptModelsIfNeeded();
        }
        scheduleDomScan();
      })
      .catch(() => {
        refreshChatGptModelsIfNeeded();
      });
  }

  function getProviderModelsFromSnapshot(provider) {
    if (provider === "chatgpt") return getChatGptModelsFromSnapshot();
    return Array.isArray(cachedProviderModels[provider]) ? cachedProviderModels[provider] : [];
  }

  // listUnifiedModels returns the full catalog (30+ ChatGPT variants, every
  // OpenCode/goal model). Curate each provider down to the good headliners so
  // the composer picker stays usable; hard-cap every section.
  const CHATGPT_HEADLINER_PATTERNS = [
    /^gpt-6\.3-astra(-wm)?$/i,
    /^gpt-6\.2-sol(-wm)?$/i,
    /^gpt-6\.1-terra(-wm)?$/i,
    /^gpt-6-luna(-wm)?$/i,
    /^gpt-6$/i,
  ];
  const CLAUDE_HEADLINER_IDS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
  const PROVIDER_SECTION_CAP = 6;

  function curateProviderModels(provider, models) {
    if (!Array.isArray(models) || models.length === 0) return [];
    let curated = [];
    if (provider === "chatgpt") {
      const used = new Set();
      for (const pat of CHATGPT_HEADLINER_PATTERNS) {
        const hit = models.find((m) => !used.has(m.id) && pat.test(formatModelDisplayName(m.id)));
        if (hit) {
          curated.push(hit);
          used.add(hit.id);
        }
      }
      if (curated.length === 0) curated = models.slice(0, PROVIDER_SECTION_CAP);
    } else if (provider === "claude") {
      const byId = new Map(models.map((m) => [formatModelDisplayName(m.id).toLowerCase(), m]));
      curated = CLAUDE_HEADLINER_IDS.map((id) => byId.get(id)).filter(Boolean);
      if (curated.length === 0) curated = models.slice(0, PROVIDER_SECTION_CAP);
    } else if (provider === "aistudio") {
      const gemini = models.filter((m) => /^gemini/i.test(String(m.id)));
      const base = gemini.length ? gemini : models;
      const pro = base.filter((m) => /pro/i.test(m.id));
      const flash = base.filter((m) => /flash/i.test(m.id) && !/pro/i.test(m.id));
      const rest = base.filter((m) => !/pro|flash/i.test(m.id));
      curated = [...pro, ...flash, ...rest].slice(0, 5);
    } else {
      // OpenCode's list is already backend-curated; just cap it.
      curated = models.slice(0, 5);
    }
    return curated.slice(0, PROVIDER_SECTION_CAP);
  }

  function getSelectedProviderModel(provider) {
    if (provider === "chatgpt") return getSelectedChatGptModel();
    try {
      const saved = window.localStorage?.getItem(providerModelStorageKey(provider));
      if (saved) return saved;
    } catch {}
    return String(latestConfig?.[providerCfgKey(provider)]?.model || "").trim();
  }
  function getSelectedProviderEffort(provider) {
    if (provider === "chatgpt") return getSelectedChatGptEffort();
    try {
      const saved = window.localStorage?.getItem(providerEffortStorageKey(provider));
      if (saved) return saved;
    } catch {}
    return String(latestConfig?.[providerCfgKey(provider)]?.thinkingEffort || "").trim();
  }
  function selectProviderEffort(provider, effort) {
    if (provider === "chatgpt") return selectChatGptEffort(effort);
    try {
      if (effort) window.localStorage?.setItem(providerEffortStorageKey(provider), effort);
      else window.localStorage?.removeItem(providerEffortStorageKey(provider));
    } catch {}
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(
        window.agyAccountBridge.saveConfig({ [providerCfgKey(provider)]: { thinkingEffort: effort || "" } })
      ).catch(() => {});
    }
  }
  const ACTIVE_PROVIDER_MODEL_KEY = "agyActiveProviderModelOverride";

  function readActiveProviderModelOverride() {
    try {
      const raw = window.localStorage?.getItem(ACTIVE_PROVIDER_MODEL_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.provider && parsed.modelId ? parsed : null;
    } catch {
      return null;
    }
  }

  function setActiveProviderModelOverride(nextOverride) {
    try {
      if (nextOverride && nextOverride.provider && nextOverride.modelId) {
        window.localStorage?.setItem(ACTIVE_PROVIDER_MODEL_KEY, JSON.stringify(nextOverride));
      } else {
        window.localStorage?.removeItem(ACTIVE_PROVIDER_MODEL_KEY);
      }
    } catch {}
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(
        window.agyAccountBridge.saveConfig({ activeProviderModel: nextOverride || null })
      ).catch(() => {});
    }
    syncComposerModelButtonOverride();
  }

  function syncComposerModelButtonOverride() {
    if (!isModEnabled("modelPicker")) {
      cleanupForeignModelPicker();
      return;
    }
    const ov = readActiveProviderModelOverride();
    const btns = document.querySelectorAll(
      ".surface-composer-card button[aria-haspopup='menu'], .surface-composer-card button[aria-haspopup='listbox'], [data-agy-role='composer'] button[aria-haspopup='menu'], [data-agy-role='composer'] button[aria-haspopup='listbox']"
    );
    for (const btn of btns) {
      if (!(btn instanceof HTMLElement)) continue;
      const txt = (btn.textContent || "").trim();
      const looksLikeModelBtn =
        btn.dataset.agyOrigModelText !== undefined ||
        /\bgemini\b|\bclaude\b|\bgpt[- ]?[0-9]|\bo[134]\b|\bsonnet\b|\bopus\b|\bhaiku\b|\bflash\b|\bpro\b/i.test(txt);
      if (!looksLikeModelBtn) continue;

      if (!ov) {
        delete btn.dataset.agyCustomModelIcon;
        if (btn.dataset.agyOrigModelText !== undefined) {
          btn.querySelectorAll(".agy-composer-model-icon").forEach((el) => el.remove());
          btn.querySelectorAll("[data-agy-hidden-native-icon='1']").forEach((el) => {
            if (el instanceof HTMLElement || el instanceof SVGElement) {
              el.style.display = "";
              delete el.dataset.agyHiddenNativeIcon;
            }
          });
          const labelSpan = btn.querySelector("[data-agy-model-label='1']") || btn.querySelector("span");
          if (labelSpan) labelSpan.textContent = btn.dataset.agyOrigModelText;
          delete btn.dataset.agyOrigModelText;
        }
        continue;
      }

      if (btn.dataset.agyOrigModelText === undefined) {
        btn.dataset.agyOrigModelText = txt;
      }
      const cleanLabel = formatModelDisplayName(ov.label || ov.modelId);
      let labelSpan = btn.querySelector("[data-agy-model-label='1']");
      if (!labelSpan) {
        const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
        let tNode;
        while ((tNode = walker.nextNode())) {
          if ((tNode.nodeValue || "").trim()) {
            const parent = tNode.parentElement;
            if (parent && parent !== btn) {
              parent.dataset.agyModelLabel = "1";
              labelSpan = parent;
            } else {
              const wrap = document.createElement("span");
              wrap.dataset.agyModelLabel = "1";
              wrap.textContent = tNode.nodeValue;
              tNode.parentNode.replaceChild(wrap, tNode);
              labelSpan = wrap;
            }
            break;
          }
        }
      }
      if (labelSpan && labelSpan.textContent !== cleanLabel) {
        labelSpan.textContent = cleanLabel;
      }
      for (const nativeIcon of btn.querySelectorAll("svg, img")) {
        if (nativeIcon.closest(".agy-composer-model-icon")) continue;
        // Keep the trailing chevron/caret SVG on the right side of the model button.
        const box = nativeIcon.getBoundingClientRect();
        const labelBox = labelSpan?.getBoundingClientRect?.();
        if (labelBox && box.left >= labelBox.right - 2) continue;
        if (nativeIcon instanceof HTMLElement || nativeIcon instanceof SVGElement) {
          nativeIcon.style.display = "none";
          nativeIcon.dataset.agyHiddenNativeIcon = "1";
        }
      }
      let iconEl = btn.querySelector(".agy-composer-model-icon");
      const composerIconSvg = getModelFamilyIconSvg(ov.provider, ov.modelId, cleanLabel);
      if (composerIconSvg) {
        btn.dataset.agyCustomModelIcon = "1";
        if (!iconEl && labelSpan?.parentNode) {
          iconEl = document.createElement("span");
          iconEl.className = "agy-composer-model-icon";
          iconEl.setAttribute("aria-hidden", "true");
          labelSpan.parentNode.insertBefore(iconEl, labelSpan);
        }
        if (iconEl && iconEl.dataset.agyIconFamily !== detectModelFamily(ov.provider, ov.modelId, cleanLabel)) {
          iconEl.dataset.agyIconFamily = detectModelFamily(ov.provider, ov.modelId, cleanLabel);
          iconEl.innerHTML = composerIconSvg;
        }
      } else {
        delete btn.dataset.agyCustomModelIcon;
        if (iconEl) iconEl.remove();
      }
    }
  }

  const DEFAULT_THINKING_EFFORTS = [
    { id: "low", label: "Low" },
    { id: "standard", label: "Standard" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "extended", label: "Extended" },
  ];

  function getEffortsForModel(provider, model) {
    const raw = Array.isArray(model?.thinkingEfforts) ? model.thinkingEfforts : [];
    if (raw.length > 0) return raw;
    if (provider === "chatgpt") {
      return [
        { id: "low", label: "Low" },
        { id: "standard", label: "Standard" },
        { id: "high", label: "High" },
        { id: "extended", label: "Extended" },
      ];
    }
    return DEFAULT_THINKING_EFFORTS;
  }

  function selectProviderModel(provider, modelId) {
    if (provider === "chatgpt") return selectChatGptModel(modelId);
    if (!modelId) return;
    try {
      window.localStorage?.setItem(providerModelStorageKey(provider), modelId);
    } catch {}
    const selected = getProviderModelsFromSnapshot(provider).find((m) => m.id === modelId);
    const currentEffort = getSelectedProviderEffort(provider);
    const allowed = getEffortsForModel(provider, selected).map((e) => e.id);
    const thinkingEffort = allowed.includes(currentEffort) ? currentEffort : allowed[0] || "standard";
    try {
      if (thinkingEffort) window.localStorage?.setItem(providerEffortStorageKey(provider), thinkingEffort);
      else window.localStorage?.removeItem(providerEffortStorageKey(provider));
    } catch {}
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(
        window.agyAccountBridge.saveConfig({ [providerCfgKey(provider)]: { model: modelId, thinkingEffort } })
      ).catch(() => {});
    }
  }

  function makeProviderEffortControl(provider, model) {
    const efforts = getEffortsForModel(provider, model);
    if (!efforts.length) return null;
    const wrap = document.createElement("label");
    wrap.className = "agy-chatgpt-thinking-control";
    const label = document.createElement("span");
    label.textContent = "Thinking effort";
    const select = document.createElement("select");
    select.className = "agy-input";
    const saved = getSelectedProviderEffort(provider);
    for (const effort of efforts) {
      const option = document.createElement("option");
      option.value = effort.id;
      option.textContent = effort.label || effort.id;
      select.appendChild(option);
    }
    if (efforts.some((effort) => effort.id === saved)) {
      select.value = saved;
    } else if (efforts.some((effort) => effort.id === "high")) {
      select.value = "high";
    }
    select.addEventListener("click", (ev) => ev.stopPropagation());
    select.addEventListener("change", (ev) => {
      ev.stopPropagation();
      selectProviderEffort(provider, select.value);
      const ov = readActiveProviderModelOverride();
      if (ov && ov.provider === provider) {
        setActiveProviderModelOverride({ ...ov, thinkingEffort: select.value });
      }
    });
    wrap.appendChild(label);
    wrap.appendChild(select);
    return wrap;
  }

  // Per-provider usage for the usage panel: Antigravity pool, Claude/ChatGPT
  // quota snapshots, AI Studio connection, and OpenCode's free tier.
  function collectProviderUsage() {
    const profiles = latestStatus?.profiles || [];
    const connected = (id) => profiles.filter((p) => p && p.hasCredentials && getProfileProviderId(p) === id);
    const out = [];

    const agy = connected("antigravity");
    if (agy.length) {
      const stats = getPooledStats();
      const rows = [];
      if (stats.pooledFrac !== null) {
        rows.push({ label: "Pool", remainingFraction: stats.pooledFrac, remainingText: stats.pooledPctText, resetTime: "" });
      }
      out.push({ id: "antigravity", label: "Antigravity", plan: `${agy.length} account${agy.length > 1 ? "s" : ""}`, rows });
    }

    const claude = connected("claude");
    if (claude.length) {
      const rows = [];
      for (const p of claude) {
        const q = p.quotaSnapshot;
        if (q && typeof q.remainingFraction === "number") {
          rows.push({
            label: p.email || p.name || "Claude",
            remainingFraction: Math.max(0, Math.min(1, q.remainingFraction)),
            remainingText: formatPct(q.remainingFraction),
            resetTime: q.resetTime || "",
          });
        }
      }
      out.push({ id: "claude", label: "Claude", plan: rows.length ? "" : "Connected", rows });
    }

    const gpt = connected("chatgpt");
    if (gpt.length) {
      const gptUsage = getChatGptUsageFromSnapshot();
      let rows = (gptUsage?.buckets || []).map((b) => ({
        label: b.label,
        remainingFraction: b.remainingFraction,
        remainingText: b.remainingText,
        resetTime: b.resetTime,
      }));
      if (!rows.length) {
        rows = gpt
          .map((p) => p.quotaSnapshot)
          .filter((q) => q && typeof q.remainingFraction === "number")
          .map((q) => ({ label: "ChatGPT", remainingFraction: q.remainingFraction, remainingText: formatPct(q.remainingFraction), resetTime: q.resetTime || "" }));
      }
      out.push({ id: "chatgpt", label: "ChatGPT", plan: gptUsage?.plan || (rows.length ? "" : "Connected"), rows });
    }

    const ai = connected("aistudio");
    if (ai.length) {
      out.push({ id: "aistudio", label: "AI Studio", plan: "Connected", rows: [] });
    }

    if (getProviderModelsFromSnapshot("opencode").length > 0) {
      out.push({ id: "opencode", label: "OpenCode", plan: "Free", rows: [] });
    }

    return out;
  }

  const PROVIDER_ENABLED_STORAGE_KEY = "agy.providerEnabled.v1";
  const ACCOUNT_PROVIDERS = [
    { id: "antigravity", label: "Antigravity" },
    { id: "claude", label: "Claude" },
    { id: "aistudio", label: "AI Studio" },
    { id: "chatgpt", label: "ChatGPT" },
  ];

  function getProfileProviderId(profile) {
    const m = String(profile?.authMethod || "").toLowerCase();
    if (m.startsWith("claude")) return "claude";
    if (m.startsWith("aistudio") || m === "gemini-web") return "aistudio";
    if (m.startsWith("chatgpt") || m === "openai" || m === "openai-web") return "chatgpt";
    return "antigravity";
  }

  function loadProviderEnabledMap() {
    const defaults = { antigravity: true, claude: true, aistudio: true, chatgpt: true };
    try {
      const raw = window.localStorage?.getItem(PROVIDER_ENABLED_STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return defaults;
      return {
        antigravity: parsed.antigravity !== false,
        claude: parsed.claude !== false,
        aistudio: parsed.aistudio !== false,
        chatgpt: parsed.chatgpt !== false,
      };
    } catch {
      return defaults;
    }
  }

  function saveProviderEnabledMap(map) {
    try {
      window.localStorage?.setItem(PROVIDER_ENABLED_STORAGE_KEY, JSON.stringify(map));
    } catch {}
  }

  function renderUnifiedProviderAccounts(container, opts = {}) {
    const { onMutate = null, onError = null } = opts;
    const profiles = latestStatus?.profiles || [];
    const activeName = String(latestStatus?.active || "").toLowerCase();
    const enabledMap = loadProviderEnabledMap();

    const byProvider = new Map(ACCOUNT_PROVIDERS.map((p) => [p.id, { active: [], excluded: [] }]));
    const seenActive = new Set();
    const seenActiveEmails = new Set();
    const seenExcluded = new Set();

    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken) || p.inPool === false) continue;
      const providerId = getProfileProviderId(p);
      const emailKey = String(p.email || "").trim().toLowerCase();
      const dedupKey = emailKey ? `${providerId}::${emailKey}` : `${providerId}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey)) continue;
      seenActive.add(dedupKey);
      if (emailKey) seenActiveEmails.add(`${providerId}::${emailKey}`);
      byProvider.get(providerId)?.active.push(p);
    }

    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken) || p.inPool !== false) continue;
      const providerId = getProfileProviderId(p);
      const emailKey = String(p.email || "").trim().toLowerCase();
      if (emailKey && seenActiveEmails.has(`${providerId}::${emailKey}`)) continue;
      const dedupKey = emailKey ? `${providerId}::${emailKey}` : `${providerId}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey) || seenExcluded.has(dedupKey)) continue;
      seenExcluded.add(dedupKey);
      byProvider.get(providerId)?.excluded.push(p);
    }

    for (const provider of ACCOUNT_PROVIDERS) {
      const group = byProvider.get(provider.id) || { active: [], excluded: [] };
      const isEnabled = enabledMap[provider.id] !== false;

      const card = document.createElement("div");
      card.className = "agy-card agy-provider-card";
      card.dataset.providerId = provider.id;
      card.dataset.providerEnabled = isEnabled ? "true" : "false";

      const header = document.createElement("div");
      header.className = "agy-provider-header";

      const titleEl = document.createElement("div");
      titleEl.className = "agy-provider-title";
      if (provider.id === "chatgpt") {
        titleEl.innerHTML = `${OPENAI_LOGO_SVG}<span>${provider.label}</span>`;
      } else {
        titleEl.textContent = provider.label;
      }

      const actions = document.createElement("div");
      actions.className = "agy-provider-actions";

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "agy-provider-add-btn";
      addBtn.textContent = "+ Add";
      addBtn.addEventListener("click", async () => {
        if (provider.id === "antigravity") {
          addBtn.disabled = true;
          try {
            await addAntigravityAccountFlow();
            const accountsView = document.getElementById(ACCOUNTS_VIEW_ID);
            if (accountsView) renderAccountsView(accountsView);
          } catch {
            openAddAccountModal("antigravity");
          } finally {
            addBtn.disabled = false;
          }
          return;
        }
        openAddAccountModal(provider.id);
      });

      const switchLabel = document.createElement("label");
      switchLabel.className = "agy-provider-switch";
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.setAttribute("role", "switch");
      toggle.className = "agy-provider-toggle";
      toggle.checked = isEnabled;
      toggle.setAttribute("aria-label", `Toggle ${provider.label}`);
      toggle.setAttribute("aria-checked", isEnabled ? "true" : "false");
      toggle.addEventListener("change", () => {
        const nextEnabled = Boolean(toggle.checked);
        enabledMap[provider.id] = nextEnabled;
        saveProviderEnabledMap(enabledMap);
        toggle.setAttribute("aria-checked", nextEnabled ? "true" : "false");
        card.dataset.providerEnabled = nextEnabled ? "true" : "false";
        if (typeof window.agyAccountBridge?.setProviderEnabled === "function") {
          void Promise.resolve(window.agyAccountBridge.setProviderEnabled(provider.id, nextEnabled)).catch(() => {});
        }
      });
      const track = document.createElement("span");
      track.className = "agy-provider-switch-track";
      switchLabel.appendChild(toggle);
      switchLabel.appendChild(track);

      actions.appendChild(addBtn);
      actions.appendChild(switchLabel);
      header.appendChild(titleEl);
      header.appendChild(actions);
      card.appendChild(header);

      const list = document.createElement("div");
      list.className = "agy-provider-list";

      for (const profile of group.active) {
        const row = document.createElement("div");
        row.className = "agy-m3-pool-item agy-provider-row";
        const label = profile.email || profile.name;
        const isActive =
          activeName &&
          (String(profile.email || "").toLowerCase() === activeName ||
            String(profile.name || "").toLowerCase() === activeName);
        if (isActive) row.setAttribute("data-active", "true");

        row.appendChild(buildProfileAvatarEl(profile, label));

        const meta = document.createElement("div");
        meta.className = "agy-m3-account-meta";
        const emailEl = document.createElement("span");
        emailEl.className = "agy-m3-email";
        emailEl.textContent = label;
        meta.appendChild(emailEl);

        const subParts = [];
        if (isActive) subParts.push("Active");
        if (profile.inCooldown) {
          subParts.push(`Cooldown ${formatCooldown(profile.cooldownRemainingSec)}`);
        }
        const quotaLine = getProfileQuotaLine(profile.name);
        if (quotaLine) subParts.push(quotaLine);
        if (subParts.length === 0) subParts.push("Connected");

        const subEl = document.createElement("span");
        subEl.className = "agy-m3-sub";
        subEl.textContent = subParts.join(" · ");
        meta.appendChild(subEl);
        row.appendChild(meta);

        if (typeof window.agyAccountBridge?.switchProfile === "function") {
          row.dataset.clickable = "true";
          row.addEventListener("click", async () => {
            try {
              latestStatus = await window.agyAccountBridge.switchProfile(profile.name);
              usageFetchedAt = 0;
              void refreshUsage(true);
              if (onMutate) onMutate();
              scheduleDomScan();
            } catch (err) {
              if (onError) onError(err?.message || "Failed to activate account");
            }
          });
        }

        if (typeof window.agyAccountBridge?.removeProfile === "function") {
          const rmBtn = document.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "agy-m3-remove-btn";
          rmBtn.title = `Remove ${label} from pool`;
          rmBtn.setAttribute("aria-label", `Remove ${label} from pool`);
          rmBtn.textContent = "×";
          rmBtn.addEventListener("click", async (ev) => {
            ev.stopPropagation();
            try {
              latestStatus = await window.agyAccountBridge.removeProfile(profile.name);
              usageFetchedAt = 0;
              void refreshUsage(true);
              if (onMutate) onMutate();
              scheduleDomScan();
            } catch (err) {
              if (onError) onError(err?.message || "Failed to remove account");
            }
          });
          row.appendChild(rmBtn);
        }

        list.appendChild(row);
      }

      for (const profile of group.excluded) {
        const row = document.createElement("div");
        row.className = "agy-m3-pool-item agy-provider-row";
        row.setAttribute("data-excluded", "true");
        const label = profile.email || profile.name;
        row.appendChild(buildProfileAvatarEl(profile, label));

        const meta = document.createElement("div");
        meta.className = "agy-m3-account-meta";
        const emailEl = document.createElement("span");
        emailEl.className = "agy-m3-email";
        emailEl.textContent = label;
        const subEl = document.createElement("span");
        subEl.className = "agy-m3-sub";
        subEl.textContent = "Removed";
        meta.appendChild(emailEl);
        meta.appendChild(subEl);
        row.appendChild(meta);

        if (typeof window.agyAccountBridge?.enableProfile === "function") {
          const addBackBtn = document.createElement("button");
          addBackBtn.type = "button";
          addBackBtn.className = "agy-m3-add-btn";
          addBackBtn.textContent = "Add back";
          addBackBtn.addEventListener("click", async (ev) => {
            ev.stopPropagation();
            try {
              latestStatus = await window.agyAccountBridge.enableProfile(profile.name);
              usageFetchedAt = 0;
              void refreshUsage(true);
              if (onMutate) onMutate();
              scheduleDomScan();
            } catch (err) {
              if (onError) onError(err?.message || "Failed to re-add account");
            }
          });
          row.appendChild(addBackBtn);
        }

        list.appendChild(row);
      }

      if (group.active.length === 0 && group.excluded.length === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-provider-empty";
        empty.textContent = "No accounts connected";
        list.appendChild(empty);
      }

      card.appendChild(list);
      container.appendChild(card);
    }
  }

  function getProfileTypeLabel(profile) {
    const m = String(profile?.authMethod || "").toLowerCase();
    if (m.startsWith("aistudio") || m === "gemini-web") return "AI Studio";
    if (m.startsWith("chatgpt") || m === "openai" || m === "openai-web") return "ChatGPT";
    if (m.startsWith("claude")) return "Claude Desktop";
    return "Antigravity";
  }

  function renderPoolList(container, opts = {}) {
    const { onMutate = null, onError = null } = opts;
    const profiles = latestStatus?.profiles || [];
    const seenActive = new Set();
    const seenActiveEmails = new Set();
    const pooled = [];
    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken) || p.inPool === false) continue;
      const method = String(p.authMethod || "antigravity").toLowerCase();
      const emailKey = String(p.email || "").trim().toLowerCase();
      const dedupKey = emailKey ? `${method}::${emailKey}` : `${method}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey)) continue;
      seenActive.add(dedupKey);
      if (emailKey) seenActiveEmails.add(emailKey);
      pooled.push(p);
    }
    const seenExcluded = new Set();
    const excluded = [];
    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken) || p.inPool !== false) continue;
      const method = String(p.authMethod || "antigravity").toLowerCase();
      const emailKey = String(p.email || "").trim().toLowerCase();
      if (emailKey && seenActiveEmails.has(emailKey)) continue;
      const dedupKey = emailKey ? `${method}::${emailKey}` : `${method}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey) || seenExcluded.has(dedupKey)) continue;
      seenExcluded.add(dedupKey);
      excluded.push(p);
    }

    const list = document.createElement("div");
    list.className = "agy-m3-account-list";

    for (const profile of pooled) {
      const row = document.createElement("div");
      row.className = "agy-m3-pool-item";

      const label = profile.email || profile.name;
      row.appendChild(buildProfileAvatarEl(profile, label));

      const meta = document.createElement("div");
      meta.className = "agy-m3-account-meta";
      const emailEl = document.createElement("span");
      emailEl.className = "agy-m3-email";
      emailEl.textContent = label;
      meta.appendChild(emailEl);
      const subParts = [];
      const typeLabel = getProfileTypeLabel(profile);
      if (typeLabel) subParts.push(typeLabel);
      if (profile.inCooldown) {
        subParts.push(`Cooldown ${formatCooldown(profile.cooldownRemainingSec)}`);
      }
      const quotaLine = getProfileQuotaLine(profile.name);
      if (quotaLine) subParts.push(quotaLine);
      if (subParts.length > 0) {
        const subEl = document.createElement("span");
        subEl.className = "agy-m3-sub";
        subEl.textContent = subParts.join(" · ");
        meta.appendChild(subEl);
      }
      row.appendChild(meta);

      if (typeof window.agyAccountBridge?.removeProfile === "function") {
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "agy-m3-remove-btn";
        rmBtn.title = `Remove ${label} from pool`;
        rmBtn.setAttribute("aria-label", `Remove ${label} from pool`);
        rmBtn.textContent = "×";
        rmBtn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          try {
            latestStatus = await window.agyAccountBridge.removeProfile(profile.name);
            usageFetchedAt = 0;
            void refreshUsage(true);
            if (onMutate) onMutate();
            scheduleDomScan();
          } catch (err) {
            if (onError) onError(err?.message || "Failed to remove account");
          }
        });
        row.appendChild(rmBtn);
      }

      list.appendChild(row);
    }

    if (pooled.length === 0) {
      const empty = document.createElement("div");
      empty.className = "agy-m3-section-label";
      empty.textContent = "No accounts in pool yet. Add or sync an account below.";
      list.appendChild(empty);
    }

    for (const profile of excluded) {
      if (!profile.hasCredentials) continue;
      const row = document.createElement("div");
      row.className = "agy-m3-pool-item";
      row.setAttribute("data-excluded", "true");

      const label = profile.email || profile.name;
      row.appendChild(buildProfileAvatarEl(profile, label));

      const meta = document.createElement("div");
      meta.className = "agy-m3-account-meta";
      const emailEl = document.createElement("span");
      emailEl.className = "agy-m3-email";
      emailEl.textContent = label;
      const subEl = document.createElement("span");
      subEl.className = "agy-m3-sub";
      subEl.textContent = "removed";
      meta.appendChild(emailEl);
      meta.appendChild(subEl);
      row.appendChild(meta);

      if (typeof window.agyAccountBridge?.enableProfile === "function") {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "agy-m3-add-btn";
        addBtn.textContent = "Add back";
        addBtn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          try {
            latestStatus = await window.agyAccountBridge.enableProfile(profile.name);
            usageFetchedAt = 0;
            void refreshUsage(true);
            if (onMutate) onMutate();
            scheduleDomScan();
          } catch (err) {
            if (onError) onError(err?.message || "Failed to re-add account");
          }
        });
        row.appendChild(addBtn);
      }

      list.appendChild(row);
    }

    container.appendChild(list);
  }

  function normalizeProviderModels(res) {
    const rawList = Array.isArray(res) ? res : Array.isArray(res?.models) ? res.models : [];
    const out = [];
    const seen = new Set();
    for (const item of rawList) {
      if (typeof item === "string") {
        const id = item.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label: formatModelDisplayName(id) });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const id = String(item.id || item.value || item.name || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const label = formatModelDisplayName(item.label || item.displayName || item.name || id);
      out.push({
        id,
        label,
        thinkingEfforts: Array.isArray(item.thinkingEfforts)
          ? item.thinkingEfforts.filter((effort) => effort && typeof effort.id === "string")
          : [],
      });
    }
    return out;
  }

  function populateDynamicModelSelect(selectEl, provider, preferredModel = "", opts = {}) {
    if (!selectEl) return Promise.resolve([]);
    const { keepSavedOption = false } = opts;
    const reqId = String((Number(selectEl.dataset.agyModelReqId || "0") || 0) + 1);
    selectEl.dataset.agyModelReqId = reqId;
    selectEl.innerHTML = "";
    const loadingOpt = document.createElement("option");
    loadingOpt.value = preferredModel || "";
    loadingOpt.textContent = "Loading models...";
    loadingOpt.disabled = true;
    loadingOpt.selected = true;
    selectEl.appendChild(loadingOpt);
    selectEl.disabled = true;

    const fetcher = window.agyAccountBridge?.listProviderModels;
    if (typeof fetcher !== "function") {
      selectEl.innerHTML = "";
      const fallbackOpt = document.createElement("option");
      fallbackOpt.value = keepSavedOption ? preferredModel || "" : "";
      fallbackOpt.textContent =
        keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
      selectEl.appendChild(fallbackOpt);
      selectEl.disabled = !keepSavedOption || !preferredModel;
      return Promise.resolve([]);
    }

    return Promise.resolve()
      .then(() => fetcher(provider))
      .then((res) => {
        if (selectEl.dataset.agyModelReqId !== reqId) return [];
        const models = normalizeProviderModels(res);
        selectEl.innerHTML = "";
        if (models.length === 0) {
          const emptyOpt = document.createElement("option");
          emptyOpt.value = keepSavedOption ? preferredModel || "" : "";
          emptyOpt.textContent =
            keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
          selectEl.appendChild(emptyOpt);
          selectEl.disabled = !keepSavedOption || !preferredModel;
          return [];
        }
        let matched = false;
        for (const m of models) {
          const opt = document.createElement("option");
          opt.value = m.id;
          opt.textContent = m.label;
          if (preferredModel && m.id === preferredModel) {
            opt.selected = true;
            matched = true;
          }
          selectEl.appendChild(opt);
        }
        if (!matched && selectEl.options.length > 0) {
          selectEl.options[0].selected = true;
        }
        selectEl.disabled = false;
        return models;
      })
      .catch(() => {
        if (selectEl.dataset.agyModelReqId !== reqId) return [];
        selectEl.innerHTML = "";
        const errOpt = document.createElement("option");
        errOpt.value = keepSavedOption ? preferredModel || "" : "";
        errOpt.textContent =
          keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
        selectEl.appendChild(errOpt);
        selectEl.disabled = !keepSavedOption || !preferredModel;
        return [];
      });
  }

  function closeAddAccountModal() {
    const bd = document.getElementById(ADD_ACCOUNT_BACKDROP_ID);
    if (bd) bd.remove();
  }

  async function addAntigravityAccountFlow() {
    const bridge = window.agyAccountBridge;
    if (typeof bridge?.signInAntigravityGoogle === "function") {
      const res = await bridge.signInAntigravityGoogle();
      if (res?.status) latestStatus = res.status;
      else if (res && Array.isArray(res.profiles)) latestStatus = res;
      else if (typeof bridge?.getStatus === "function") latestStatus = await bridge.getStatus();
    } else {
      const name = `acct-${(latestStatus?.poolCount || 0) + 1}`;
      if (typeof bridge?.saveLocalProfile === "function") {
        const res = await bridge.saveLocalProfile(name);
        latestStatus = res?.status || res;
      }
      if (typeof bridge?.syncRemote === "function") {
        latestStatus = await bridge.syncRemote();
      }
    }
    usageFetchedAt = 0;
    void refreshUsage(true);
    scheduleDomScan();
  }

  function openAddAccountModal(initialType = "antigravity") {
    syncThemeClass();
    closeAddAccountModal();

    let selectedType = initialType;
    let modalError = null;
    let modalInfo = null;
    let busy = false;

    const bd = document.createElement("div");
    bd.id = ADD_ACCOUNT_BACKDROP_ID;
    bd.addEventListener("click", (ev) => {
      if (ev.target === bd && !busy) closeAddAccountModal();
    });

    const modal = document.createElement("div");
    modal.id = ADD_ACCOUNT_MODAL_ID;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Add account to pool");

    const renderBody = () => {
      modal.innerHTML = "";

      const top = document.createElement("div");
      top.className = "agy-add-modal-top";
      const titleWrap = document.createElement("div");
      const title = document.createElement("div");
      title.className = "agy-card-title";
      title.textContent = "Add account to pool";
      const subtitle = document.createElement("div");
      subtitle.className = "agy-card-sub";
      subtitle.textContent = "Choose an account type to add to the unified rotation pool.";
      titleWrap.appendChild(title);
      titleWrap.appendChild(subtitle);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "agy-bg-seg-btn";
      closeBtn.textContent = "Close";
      closeBtn.addEventListener("click", () => {
        if (!busy) closeAddAccountModal();
      });
      top.appendChild(titleWrap);
      top.appendChild(closeBtn);
      modal.appendChild(top);

      const typeGrid = document.createElement("div");
      typeGrid.className = "agy-add-type-grid";
      const types = [
        {
          id: "antigravity",
          title: "Antigravity",
          desc: "Google OAuth login or devbox sync",
        },
        {
          id: "aistudio",
          title: "Google AI Studio",
          desc: "Chrome sign-in or cookie file",
        },
        {
          id: "chatgpt",
          title: "ChatGPT",
          desc: "chatgpt.com web session",
        },
        {
          id: "claude",
          title: "Claude Desktop",
          desc: "Local Claude account and usage",
        },
      ];
      for (const t of types) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = `agy-add-type-card${selectedType === t.id ? " is-active" : ""}`;
        card.setAttribute("data-account-type", t.id);
        const tTitle = document.createElement("span");
        tTitle.className = "agy-add-type-title";
        tTitle.textContent = t.title;
        const tDesc = document.createElement("span");
        tDesc.className = "agy-add-type-desc";
        tDesc.textContent = t.desc;
        card.appendChild(tTitle);
        card.appendChild(tDesc);
        card.addEventListener("click", () => {
          if (busy || selectedType === t.id) return;
          selectedType = t.id;
          modalError = null;
          modalInfo = null;
          renderBody();
        });
        typeGrid.appendChild(card);
      }
      modal.appendChild(typeGrid);

      const form = document.createElement("div");
      form.className = "agy-add-form";

      if (selectedType === "antigravity") {
        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "agy-btn-primary";
        signInBtn.textContent = "Save current Antigravity account & sync";
        signInBtn.addEventListener("click", async () => {
          signInBtn.disabled = true;
          modalError = null;
          try {
            const label = `acct-${(latestStatus?.poolCount || 0) + 1}`;
            if (typeof window.agyAccountBridge?.saveLocalProfile === "function") {
              latestStatus = await window.agyAccountBridge.saveLocalProfile(label);
            }
            if (typeof window.agyAccountBridge?.syncRemote === "function") {
              latestStatus = await window.agyAccountBridge.syncRemote();
            }
            closeAddAccountModal();
            usageFetchedAt = 0;
            void refreshUsage(true);
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Failed to save Antigravity account";
            renderBody();
          } finally {
            signInBtn.disabled = false;
          }
        });
        form.appendChild(signInBtn);

        const onSyncTarget = Boolean(latestStatus?.isSyncSelf);
        const orDiv = document.createElement("div");
        orDiv.className = "agy-add-divider-label";
        orDiv.textContent = onSyncTarget ? "Or save current login" : "Or save current login / sync from devbox";
        form.appendChild(orDiv);

        const labelInput = document.createElement("input");
        labelInput.className = "agy-input";
        labelInput.placeholder = "Profile label (e.g. work)";
        labelInput.value = `acct-${(latestStatus?.poolCount || 0) + 1}`;
        form.appendChild(labelInput);

        if (typeof window.agyAccountBridge?.listProviderModels === "function") {
          void window.agyAccountBridge.listProviderModels("antigravity").catch(() => undefined);
        }

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";

        const saveCurBtn = document.createElement("button");
        saveCurBtn.type = "button";
        saveCurBtn.className = "agy-btn-secondary";
        saveCurBtn.textContent = "Save current login to pool";
        saveCurBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.saveLocalProfile !== "function") {
            modalError = "Run: agentic-patches accounts add " + (labelInput.value.trim() || "default");
            renderBody();
            return;
          }
          busy = true;
          saveCurBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.saveLocalProfile(labelInput.value.trim() || "default");
            latestStatus = res.status;
            usageFetchedAt = 0;
            void refreshUsage(true);
            closeAddAccountModal();
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Failed to save current login";
            busy = false;
            renderBody();
          }
        });

        const syncBtn = document.createElement("button");
        syncBtn.type = "button";
        syncBtn.className = "agy-btn-secondary";
        syncBtn.textContent = "Sync from devbox";
        syncBtn.addEventListener("click", async () => {
          const host = latestConfig?.remoteSync?.host || "devbox";
          if (typeof window.agyAccountBridge?.syncRemote !== "function") {
            modalError = `Run: agentic-patches accounts setup --remote ${host}`;
            renderBody();
            return;
          }
          busy = true;
          syncBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.syncRemote({
              host,
              user: latestConfig?.remoteSync?.user || "",
              sshPort: latestConfig?.remoteSync?.sshPort || 22,
              enabled: true,
              syncClaude: true,
            });
            latestStatus = res.status;
            usageFetchedAt = 0;
            await refreshConfigAndIdentity();
            void refreshUsage(true);
            closeAddAccountModal();
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Sync failed";
            busy = false;
            renderBody();
          }
        });

        btnRow.appendChild(saveCurBtn);
        if (!onSyncTarget) btnRow.appendChild(syncBtn);
        form.appendChild(btnRow);
      } else if (selectedType === "aistudio") {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent =
          "Sign in to Google AI Studio in Chrome/Patchright. Your session is saved automatically. You can also import an existing cookie file.";
        form.appendChild(desc);

        const labelInput = document.createElement("input");
        labelInput.className = "agy-input";
        labelInput.placeholder = "Profile label (e.g. aistudio-main)";
        labelInput.value = `aistudio-${(latestStatus?.poolCount || 0) + 1}`;

        const modelSelect = document.createElement("select");
        modelSelect.className = "agy-input";
        const curAiModel = latestConfig?.aiStudio?.model || "";
        void populateDynamicModelSelect(modelSelect, "aistudio", curAiModel);

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";

        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "agy-btn-primary";
        signInBtn.textContent = "Sign in with Chrome";
        signInBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.signInAiStudioWeb !== "function") {
            modalError = "AI Studio web session bridge unavailable. Re-apply agentic-patches and restart.";
            renderBody();
            return;
          }
          const label = labelInput.value.trim() || `aistudio-${(latestStatus?.poolCount || 0) + 1}`;
          const model = modelSelect.value || latestConfig?.aiStudio?.model || "";
          busy = true;
          modalError = null;
          modalInfo = null;
          signInBtn.disabled = true;
          signInBtn.textContent = "Complete sign-in in Chrome...";
          try {
            const res = await window.agyAccountBridge.signInAiStudioWeb({ name: label, model });
            if (res?.status) latestStatus = res.status;
            void populateDynamicModelSelect(modelSelect, "aistudio", model);
            if (res?.captured) {
              usageFetchedAt = 0;
              await refreshStatus();
              void refreshUsage(true);
              closeAddAccountModal();
              scheduleDomScan();
              return;
            }
            modalInfo = "Finish sign-in in Chrome. The account will be captured automatically.";
            busy = false;
            renderBody();
          } catch (err) {
            modalError = err?.message || "Failed to open Google AI Studio sign-in";
            busy = false;
            renderBody();
          }
        });

        const captureBtn = document.createElement("button");
        captureBtn.type = "button";
        captureBtn.className = "agy-btn-secondary";
        captureBtn.textContent = "Import cookies from file";
        captureBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.captureAiStudioWeb !== "function") {
            modalError = "AI Studio web session bridge unavailable. Re-apply agentic-patches and restart.";
            renderBody();
            return;
          }
          const label = labelInput.value.trim() || `aistudio-${(latestStatus?.poolCount || 0) + 1}`;
          const model = modelSelect.value || latestConfig?.aiStudio?.model || "";
          busy = true;
          modalError = null;
          modalInfo = null;
          captureBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.captureAiStudioWeb({ name: label, model });
            if (res?.cancelled) {
              busy = false;
              renderBody();
              return;
            }
            if (res?.status) latestStatus = res.status;
            await populateDynamicModelSelect(modelSelect, "aistudio", model);
            usageFetchedAt = 0;
            await refreshStatus();
            void refreshUsage(true);
            closeAddAccountModal();
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Failed to import Google AI Studio cookies";
            busy = false;
            renderBody();
          }
        });

        btnRow.appendChild(signInBtn);
        btnRow.appendChild(captureBtn);
        form.appendChild(btnRow);
        const advanced = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Advanced: account name and default model";
        advanced.appendChild(summary);
        advanced.appendChild(labelInput);
        advanced.appendChild(modelSelect);
        form.appendChild(advanced);
      } else if (selectedType === "chatgpt") {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent =
          "Sign in to ChatGPT in Chrome/Patchright. Your session is saved automatically. You can also import an existing cookie file.";
        form.appendChild(desc);

        const labelInput = document.createElement("input");
        labelInput.className = "agy-input";
        labelInput.placeholder = "Profile label (e.g. chatgpt-main)";
        labelInput.value = `chatgpt-${(latestStatus?.poolCount || 0) + 1}`;

        const modelSelect = document.createElement("select");
        modelSelect.className = "agy-input";
        const curGptModel = latestConfig?.chatgpt?.model || "";
        void populateDynamicModelSelect(modelSelect, "chatgpt", curGptModel);

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";

        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "agy-btn-primary";
        signInBtn.textContent = "Sign in to ChatGPT";
        signInBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.signInChatGptWeb !== "function") {
            modalError = "ChatGPT web session bridge unavailable. Re-apply agentic-patches and restart.";
            renderBody();
            return;
          }
          const label = labelInput.value.trim() || `chatgpt-${(latestStatus?.poolCount || 0) + 1}`;
          const model = modelSelect.value || latestConfig?.chatgpt?.model || "";
          busy = true;
          modalError = null;
          modalInfo = null;
          signInBtn.disabled = true;
          signInBtn.textContent = "Complete sign-in in Chrome...";
          try {
            const res = await window.agyAccountBridge.signInChatGptWeb({ name: label, model });
            if (res?.status) latestStatus = res.status;
            void populateDynamicModelSelect(modelSelect, "chatgpt", model);
            if (res?.captured) {
              usageFetchedAt = 0;
              await refreshStatus();
              void refreshUsage(true);
              closeAddAccountModal();
              scheduleDomScan();
              return;
            }
            modalInfo = "Finish sign-in in Chrome. The account will be captured automatically.";
            busy = false;
            renderBody();
          } catch (err) {
            modalError = err?.message || "Failed to open ChatGPT sign-in";
            busy = false;
            renderBody();
          }
        });

        const captureBtn = document.createElement("button");
        captureBtn.type = "button";
        captureBtn.className = "agy-btn-secondary";
        captureBtn.textContent = "Import cookies from file";
        captureBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.captureChatGptWeb !== "function") {
            modalError = "ChatGPT web session bridge unavailable. Re-apply agentic-patches and restart.";
            renderBody();
            return;
          }
          const label = labelInput.value.trim() || `chatgpt-${(latestStatus?.poolCount || 0) + 1}`;
          const model = modelSelect.value || latestConfig?.chatgpt?.model || "";
          busy = true;
          modalError = null;
          modalInfo = null;
          captureBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.captureChatGptWeb({ name: label, model });
            if (res?.cancelled) {
              busy = false;
              renderBody();
              return;
            }
            if (res?.status) latestStatus = res.status;
            await populateDynamicModelSelect(modelSelect, "chatgpt", model);
            usageFetchedAt = 0;
            await refreshStatus();
            void refreshUsage(true);
            closeAddAccountModal();
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Failed to import ChatGPT cookies";
            busy = false;
            renderBody();
          }
        });

        btnRow.appendChild(signInBtn);
        btnRow.appendChild(captureBtn);
        form.appendChild(btnRow);
        const advanced = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Advanced: account name and default model";
        advanced.appendChild(summary);
        advanced.appendChild(labelInput);
        advanced.appendChild(modelSelect);
        form.appendChild(advanced);
      } else if (selectedType === "claude") {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent =
          "Imports your signed-in Claude Desktop credentials (~/.claude/.credentials.json or ~/.local/state/claude-account) into the unified pool with live usage and cooldown tracking.";
        form.appendChild(desc);

        const labelInput = document.createElement("input");
        labelInput.className = "agy-input";
        labelInput.placeholder = "Profile label (e.g. claude-desktop)";
        labelInput.value = "claude-desktop";
        form.appendChild(labelInput);

        const claudeModelSelect = document.createElement("select");
        claudeModelSelect.className = "agy-input";
        void populateDynamicModelSelect(claudeModelSelect, "claude", latestConfig?.claudeDesktop?.model || "");
        form.appendChild(claudeModelSelect);

        const importBtn = document.createElement("button");
        importBtn.type = "button";
        importBtn.className = "agy-btn-primary";
        importBtn.textContent = "Import Claude Desktop account";
        importBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.saveClaudeDesktopProfile !== "function") {
            modalError = "Claude Desktop pool bridge unavailable. Re-apply agentic-patches and restart.";
            renderBody();
            return;
          }
          const label = labelInput.value.trim() || "claude-desktop";
          busy = true;
          importBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.saveClaudeDesktopProfile(label);
            latestStatus = res.status;
            await populateDynamicModelSelect(claudeModelSelect, "claude", claudeModelSelect.value || "");
            usageFetchedAt = 0;
            await refreshStatus();
            void refreshUsage(true);
            closeAddAccountModal();
            scheduleDomScan();
          } catch (err) {
            modalError = err?.message || "Failed to import Claude Desktop account";
            busy = false;
            renderBody();
          }
        });
        form.appendChild(importBtn);
      }

      modal.appendChild(form);

      if (modalInfo) {
        const infoEl = document.createElement("div");
        infoEl.className = "agy-status-msg";
        infoEl.textContent = modalInfo;
        modal.appendChild(infoEl);
      }

      if (modalError) {
        const errEl = document.createElement("div");
        errEl.className = "agy-m3-error";
        errEl.textContent = modalError;
        modal.appendChild(errEl);
      }
    };

    renderBody();
    bd.appendChild(modal);
    document.body.appendChild(bd);
  }

  function renderMenu() {
    syncThemeClass();
    const menu = getOrCreateMenu();
    menu.innerHTML = "";

    const headerLabel = document.createElement("div");
    headerLabel.className = "agy-m3-section-label";
    headerLabel.textContent = "Account pool";
    menu.appendChild(headerLabel);

    renderPoolList(menu, {
      onMutate: () => renderMenu(),
      onError: (msg) => {
        menuError = msg;
        renderMenu();
      },
    });

    const midDivider = document.createElement("div");
    midDivider.className = "agy-m3-divider";
    menu.appendChild(midDivider);

    const quickActions = [
      {
        label: "+ Add Antigravity",
        run: async () => {
          await addAntigravityAccountFlow();
          renderMenu();
        },
      },
      {
        label: "+ Add AI Studio",
        run: async () => {
          closeMenu();
          openAddAccountModal("aistudio");
        },
      },
      {
        label: "+ Add ChatGPT",
        run: async () => {
          closeMenu();
          openAddAccountModal("chatgpt");
        },
      },
      {
        label: "+ Add Claude (Claude Desktop)",
        run: async () => {
          closeMenu();
          if (typeof window.agyAccountBridge?.launchClaudeDesktop === "function") {
            latestStatus = await window.agyAccountBridge.launchClaudeDesktop();
            usageFetchedAt = 0;
            void refreshUsage(true);
            scheduleDomScan();
          } else if (typeof window.agyAccountBridge?.saveClaudeDesktopProfile === "function") {
            latestStatus = await window.agyAccountBridge.saveClaudeDesktopProfile("claude-desktop", {});
            usageFetchedAt = 0;
            void refreshUsage(true);
            scheduleDomScan();
          }
        },
      },
    ];

    const actionList = document.createElement("div");
    actionList.className = "agy-m3-action-list";
    for (const act of quickActions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "agy-m3-action-row";
      const cleanLabel = String(act.label || "").replace(/^\+\s*/, "");
      const plus = document.createElement("span");
      plus.className = "agy-m3-action-plus";
      plus.setAttribute("aria-hidden", "true");
      plus.textContent = "+";
      const text = document.createElement("span");
      text.className = "agy-m3-action-label";
      text.textContent = ` ${cleanLabel}`;
      btn.appendChild(plus);
      btn.appendChild(text);
      btn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        menuError = null;
        try {
          await act.run();
        } catch (err) {
          menuError = err?.message || `Failed: ${act.label}`;
          renderMenu();
        }
      });
      actionList.appendChild(btn);
    }
    menu.appendChild(actionList);

    if (menuError) {
      const errEl = document.createElement("div");
      errEl.className = "agy-m3-error";
      errEl.textContent = menuError;
      menu.appendChild(errEl);
    }

    positionMenu(menu, currentAnchor);
  }

  function openMenu() {
    if (!currentAnchor) return;
    menuOpen = true;
    menuError = null;
    currentAnchor.setAttribute("aria-expanded", "true");
    renderMenu();
  }

  function closeMenu() {
    menuOpen = false;
    const menu = document.getElementById(MENU_ID);
    if (menu) menu.hidden = true;
    if (currentAnchor) currentAnchor.setAttribute("aria-expanded", "false");
  }

  function toggleMenu() {
    if (menuOpen) closeMenu();
    else {
      void Promise.all([refreshStatus(), refreshConfigAndIdentity()]).then(() => {
        if (currentAnchor) openMenu();
      });
    }
  }

  // ---- Shared Remote/Local Configuration Form Builder ----
  function buildAccountManagerContent(opts = {}) {
    const { isSetupModal = false, onDone = null } = opts;
    const container = document.createElement("div");
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "12px";

    const cfg = latestConfig || { accountMode: "local", remoteSync: {} };
    let selectedMode = cfg.accountMode === "remote" ? "remote" : "local";

    if (isSetupModal) {
      const idCard = document.createElement("div");
      idCard.className = "agy-card";
      const idHeader = document.createElement("div");
      idHeader.className = "agy-card-header";
      const idLeft = document.createElement("div");
      idLeft.style.display = "flex";
      idLeft.style.alignItems = "center";
      idLeft.style.gap = "12px";

      const avUrl = getAvatarUrl();
      if (avUrl) {
        const avImg = document.createElement("img");
        avImg.className = "agy-m3-avatar-lg";
        avImg.src = avUrl;
        avImg.alt = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
        idLeft.appendChild(avImg);
      }
      const idText = document.createElement("div");
      const idTitle = document.createElement("div");
      idTitle.className = "agy-card-title";
      idTitle.textContent = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
      const idSub = document.createElement("div");
      idSub.className = "agy-card-sub";
      idSub.textContent = "Choose remote server sync or local accounts. Chats stay preserved when switching backends.";
      idText.appendChild(idTitle);
      idText.appendChild(idSub);
      idLeft.appendChild(idText);
      idHeader.appendChild(idLeft);
      idCard.appendChild(idHeader);
      container.appendChild(idCard);
    } else {
      renderUnifiedProviderAccounts(container, {
        onMutate: () => renderAccountsViewContent(),
      });
    }

    // Source configuration card: Remote SSH Sync vs Local Profile
    const srcCard = document.createElement("div");
    srcCard.className = "agy-card";

    const seg = document.createElement("div");
    seg.className = "agy-seg-tabs";
    const remoteBtn = document.createElement("button");
    remoteBtn.type = "button";
    remoteBtn.className = "agy-seg-btn";
    remoteBtn.textContent = "Sync with server";
    const localBtn = document.createElement("button");
    localBtn.type = "button";
    localBtn.className = "agy-seg-btn";
    localBtn.textContent = "Run locally";
    seg.appendChild(remoteBtn);
    seg.appendChild(localBtn);
    srcCard.appendChild(seg);

    const bodyArea = document.createElement("div");
    bodyArea.style.display = "flex";
    bodyArea.style.flexDirection = "column";
    bodyArea.style.gap = "10px";
    srcCard.appendChild(bodyArea);

    const statusLine = document.createElement("div");
    statusLine.className = "agy-status-msg";

    function renderModeForm() {
      remoteBtn.setAttribute("data-active", selectedMode === "remote" ? "true" : "false");
      localBtn.setAttribute("data-active", selectedMode === "local" ? "true" : "false");
      bodyArea.innerHTML = "";

      if (selectedMode === "remote") {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent = "Pull Antigravity account credentials and Claude rules over SSH without overwriting local chats.";
        bodyArea.appendChild(desc);

        const grid = document.createElement("div");
        grid.className = "agy-form-grid";

        const fHost = document.createElement("div");
        fHost.className = "agy-field";
        const lHost = document.createElement("label");
        lHost.textContent = "SSH Host";
        const iHost = document.createElement("input");
        iHost.className = "agy-input";
        iHost.placeholder = "devbox";
        iHost.value = cfg.remoteSync?.host || "devbox";
        fHost.appendChild(lHost);
        fHost.appendChild(iHost);

        const fUser = document.createElement("div");
        fUser.className = "agy-field";
        const lUser = document.createElement("label");
        lUser.textContent = "SSH User (optional)";
        const iUser = document.createElement("input");
        iUser.className = "agy-input";
        iUser.placeholder = "dev";
        iUser.value = cfg.remoteSync?.user || "";
        fUser.appendChild(lUser);
        fUser.appendChild(iUser);

        const fPort = document.createElement("div");
        fPort.className = "agy-field";
        const lPort = document.createElement("label");
        lPort.textContent = "SSH Port";
        const iPort = document.createElement("input");
        iPort.className = "agy-input";
        iPort.type = "number";
        iPort.value = String(cfg.remoteSync?.sshPort || 22);
        fPort.appendChild(lPort);
        fPort.appendChild(iPort);

        grid.appendChild(fHost);
        grid.appendChild(fUser);
        grid.appendChild(fPort);
        bodyArea.appendChild(grid);

        if (cfg.remoteSync?.lastSyncAt) {
          statusLine.textContent = `Last synced: ${new Date(cfg.remoteSync.lastSyncAt).toLocaleString()}`;
        } else if (cfg.remoteSync?.lastError) {
          statusLine.textContent = `Last error: ${cfg.remoteSync.lastError}`;
        } else {
          statusLine.textContent = "";
        }

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";
        const syncBtn = document.createElement("button");
        syncBtn.type = "button";
        syncBtn.className = "agy-btn-primary";
        syncBtn.textContent = "Connect & Sync now";
        syncBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.syncRemote !== "function") {
            statusLine.textContent = "Restart Antigravity once or run: agentic-patches accounts setup --remote " + (iHost.value.trim() || "devbox");
            return;
          }
          syncBtn.disabled = true;
          statusLine.textContent = "Syncing accounts over SSH...";
          try {
            const res = await window.agyAccountBridge.syncRemote({
              host: iHost.value.trim(),
              user: iUser.value.trim(),
              sshPort: Number(iPort.value) || 22,
              enabled: true,
              syncClaude: true,
            });
            latestStatus = res.status;
            await refreshConfigAndIdentity();
            statusLine.textContent = `Synced ${res.syncedProfiles.length} account(s) cleanly. Reloading IDE...`;
            scheduleDomScan();
            if (isSetupModal) {
              setTimeout(() => window.location.reload(), 600);
            }
            if (onDone) onDone();
          } catch (err) {
            statusLine.textContent = `Sync failed: ${err?.message || err}`;
          } finally {
            syncBtn.disabled = false;
          }
        });
        btnRow.appendChild(syncBtn);

        if (isSetupModal) {
          const skipBtn = document.createElement("button");
          skipBtn.type = "button";
          skipBtn.className = "agy-btn-secondary";
          skipBtn.textContent = "Dismiss";
          skipBtn.addEventListener("click", () => {
            setupDismissed = true;
            closeSetupModal();
          });
          btnRow.appendChild(skipBtn);
        }

        bodyArea.appendChild(btnRow);
        bodyArea.appendChild(statusLine);
      } else {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent = "Snapshot your current Antigravity login as a switchable local profile without overwriting chats.";
        bodyArea.appendChild(desc);

        const fName = document.createElement("div");
        fName.className = "agy-field";
        const lName = document.createElement("label");
        lName.textContent = "Profile label";
        const iName = document.createElement("input");
        iName.className = "agy-input";
        iName.placeholder = "default, work, secondary";
        iName.value = "default";
        fName.appendChild(lName);
        fName.appendChild(iName);
        bodyArea.appendChild(fName);

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "agy-btn-primary";
        saveBtn.textContent = "Save current account";
        saveBtn.addEventListener("click", async () => {
          const profileLabel = iName.value.trim() || "default";
          if (typeof window.agyAccountBridge?.saveLocalProfile !== "function") {
            statusLine.textContent = "Restart Antigravity once or run: agentic-patches accounts save " + profileLabel;
            return;
          }
          saveBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.saveLocalProfile(profileLabel);
            latestStatus = res.status;
            await refreshConfigAndIdentity();
            statusLine.textContent = `Saved local profile "${res.profile}". Sign into another Google account and repeat to add more.`;
            scheduleDomScan();
            if (onDone) onDone();
          } catch (err) {
            statusLine.textContent = err?.message || "Failed to save profile";
          } finally {
            saveBtn.disabled = false;
          }
        });
        btnRow.appendChild(saveBtn);

        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "agy-btn-secondary";
        signInBtn.textContent = "Sync from devbox";
        signInBtn.addEventListener("click", async () => {
          signInBtn.disabled = true;
          try {
            if (typeof window.agyAccountBridge?.syncRemote === "function") {
              latestStatus = await window.agyAccountBridge.syncRemote();
              usageFetchedAt = 0;
              void refreshUsage(true);
              if (isSetupModal) closeSetupModal();
            }
          } catch (err) {
            statusLine.textContent = err?.message || "Sync failed";
          } finally {
            signInBtn.disabled = false;
          }
        });
        btnRow.appendChild(signInBtn);

        if (isSetupModal) {
          const localOnlyBtn = document.createElement("button");
          localOnlyBtn.type = "button";
          localOnlyBtn.className = "agy-btn-secondary";
          localOnlyBtn.textContent = "Use local mode";
          localOnlyBtn.addEventListener("click", async () => {
            if (typeof window.agyAccountBridge?.saveConfig === "function") {
              await window.agyAccountBridge.saveConfig({ accountMode: "local" });
              await refreshConfigAndIdentity();
            }
            setupDismissed = true;
            closeSetupModal();
          });
          btnRow.appendChild(localOnlyBtn);
        }

        bodyArea.appendChild(btnRow);
        bodyArea.appendChild(statusLine);

        // Web Session & Native Backend Switcher (Google AI Studio, ChatGPT, Claude Desktop)
        const aiCard = document.createElement("div");
        aiCard.className = "agy-card";
        const aiTitle = document.createElement("div");
        aiTitle.className = "agy-card-title";
        aiTitle.textContent = "Web Sessions & Backends (AI Studio, ChatGPT, Claude Desktop)";
        const aiSub = document.createElement("div");
        aiSub.className = "agy-card-sub";
        aiSub.textContent =
          "Link Google AI Studio and ChatGPT using Chrome or a cookie file, and use your Claude Desktop accounts directly.";
        aiCard.appendChild(aiTitle);
        aiCard.appendChild(aiSub);

        let aiMode = cfg.aiStudio?.mode === "always" ? "always" : "fallback";
        const modeSeg = document.createElement("div");
        modeSeg.className = "agy-seg-tabs";
        const agyModeBtn = document.createElement("button");
        agyModeBtn.type = "button";
        agyModeBtn.className = "agy-seg-btn";
        agyModeBtn.textContent = "Antigravity (AI Studio fallback)";
        const aistudioModeBtn = document.createElement("button");
        aistudioModeBtn.type = "button";
        aistudioModeBtn.className = "agy-seg-btn";
        aistudioModeBtn.textContent = "Google AI Studio (Web session)";
        const syncModeBtns = () => {
          agyModeBtn.setAttribute("data-active", aiMode === "fallback" ? "true" : "false");
          aistudioModeBtn.setAttribute("data-active", aiMode === "always" ? "true" : "false");
        };
        agyModeBtn.addEventListener("click", () => {
          aiMode = "fallback";
          syncModeBtns();
        });
        aistudioModeBtn.addEventListener("click", () => {
          aiMode = "always";
          syncModeBtns();
        });
        syncModeBtns();
        modeSeg.appendChild(agyModeBtn);
        modeSeg.appendChild(aistudioModeBtn);
        aiCard.appendChild(modeSeg);

        const claudeLbl = document.createElement("label");
        claudeLbl.className = "agy-bg-check";
        claudeLbl.style.margin = "4px 0";
        const claudeCb = document.createElement("input");
        claudeCb.type = "checkbox";
        claudeCb.checked = cfg.claudeDesktop?.enabled !== false;
        claudeLbl.appendChild(claudeCb);
        claudeLbl.appendChild(document.createTextNode("Replace built-in Claude with Claude Desktop & integrate usage limits"));
        aiCard.appendChild(claudeLbl);

        const modelGrid = document.createElement("div");
        modelGrid.className = "agy-form-grid";

        const fModel = document.createElement("div");
        fModel.className = "agy-field";
        const lModel = document.createElement("label");
        lModel.textContent = "AI Studio default model";
        const iModel = document.createElement("select");
        iModel.className = "agy-input";
        void populateDynamicModelSelect(iModel, "aistudio", cfg.aiStudio?.model || "", { keepSavedOption: true });
        fModel.appendChild(lModel);
        fModel.appendChild(iModel);

        const fGpt = document.createElement("div");
        fGpt.className = "agy-field";
        const lGpt = document.createElement("label");
        lGpt.textContent = "ChatGPT default model";
        const iGpt = document.createElement("select");
        iGpt.className = "agy-input";
        const effortHost = document.createElement("div");
        effortHost.className = "agy-chatgpt-effort-settings";
        let configGptModels = [];
        let currentEffort = cfg.chatgpt?.thinkingEffort || getSelectedChatGptEffort();
        const refreshEffortInput = () => {
          effortHost.innerHTML = "";
          const model = configGptModels.find((m) => m.id === iGpt.value);
          const efforts = Array.isArray(model?.thinkingEfforts) ? model.thinkingEfforts : [];
          if (efforts.length === 0) return;
          const effortLabel = document.createElement("label");
          effortLabel.textContent = "Thinking effort";
          const effortSelect = document.createElement("select");
          effortSelect.className = "agy-input";
          for (const effort of efforts) {
            const opt = document.createElement("option");
            opt.value = effort.id;
            opt.textContent = effort.label || effort.id;
            effortSelect.appendChild(opt);
          }
          effortSelect.value = efforts.some((effort) => effort.id === currentEffort)
            ? currentEffort
            : efforts[0].id;
          currentEffort = effortSelect.value;
          effortSelect.addEventListener("change", () => { currentEffort = effortSelect.value; });
          effortHost.appendChild(effortLabel);
          effortHost.appendChild(effortSelect);
        };
        void populateDynamicModelSelect(iGpt, "chatgpt", cfg.chatgpt?.model || "", { keepSavedOption: true })
          .then((models) => {
            configGptModels = models;
            refreshEffortInput();
          });
        iGpt.addEventListener("change", refreshEffortInput);
        fGpt.appendChild(lGpt);
        fGpt.appendChild(iGpt);
        fGpt.appendChild(effortHost);

        const fOpenCode = document.createElement("div");
        fOpenCode.className = "agy-field";
        const lOpenCode = document.createElement("label");
        lOpenCode.textContent = "OpenCode free model";
        const iOpenCode = document.createElement("select");
        iOpenCode.className = "agy-input";
        const openCodeEffortHost = document.createElement("div");
        let openCodeEffort = cfg.opencode?.thinkingEffort || "";
        let openCodeModels = [];
        const showOpenCodeEfforts = () => {
          openCodeEffortHost.replaceChildren();
          const model = openCodeModels.find((entry) => entry.id === iOpenCode.value);
          const efforts = Array.isArray(model?.thinkingEfforts) ? model.thinkingEfforts : [];
          if (!efforts.length) {
            openCodeEffort = "";
            return;
          }
          const label = document.createElement("label");
          label.textContent = "Reasoning level";
          const select = document.createElement("select");
          select.className = "agy-input";
          for (const effort of efforts) {
            const option = document.createElement("option");
            option.value = effort.id;
            option.textContent = effort.label || effort.id;
            select.appendChild(option);
          }
          select.value = efforts.some((effort) => effort.id === openCodeEffort)
            ? openCodeEffort : efforts[0].id;
          openCodeEffort = select.value;
          select.addEventListener("change", () => { openCodeEffort = select.value; });
          openCodeEffortHost.appendChild(label);
          openCodeEffortHost.appendChild(select);
        };
        if (typeof window.agyAccountBridge?.listUnifiedModels === "function") {
          void window.agyAccountBridge.listUnifiedModels("opencode").then((catalog) => {
            openCodeModels = Array.isArray(catalog?.models) ? catalog.models : [];
            for (const item of openCodeModels) {
              const option = document.createElement("option");
              option.value = item.id;
              option.textContent = formatModelDisplayName(item.label || item.id);
              option.title = item.canonicalId || item.id;
              iOpenCode.appendChild(option);
            }
            if (openCodeModels.some((item) => item.id === cfg.opencode?.model)) {
              iOpenCode.value = cfg.opencode.model;
            }
            showOpenCodeEfforts();
          }).catch(() => {
            const option = document.createElement("option");
            option.textContent = "OpenCode catalog unavailable";
            option.value = "";
            iOpenCode.appendChild(option);
          });
        } else {
          const option = document.createElement("option");
          option.textContent = "Restart to load OpenCode models";
          option.value = "";
          iOpenCode.appendChild(option);
        }
        iOpenCode.addEventListener("change", showOpenCodeEfforts);
        fOpenCode.appendChild(lOpenCode);
        fOpenCode.appendChild(iOpenCode);
        fOpenCode.appendChild(openCodeEffortHost);

        modelGrid.appendChild(fModel);
        modelGrid.appendChild(fGpt);
        modelGrid.appendChild(fOpenCode);
        aiCard.appendChild(modelGrid);

        const aiBtnRow = document.createElement("div");
        aiBtnRow.className = "agy-btn-row";

        const aiSaveBtn = document.createElement("button");
        aiSaveBtn.type = "button";
        aiSaveBtn.className = "agy-btn-primary";
        aiSaveBtn.textContent = "Save backend settings";
        aiSaveBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.saveConfig !== "function") {
            statusLine.textContent = "Restart Antigravity once to save backend settings.";
            return;
          }
          aiSaveBtn.disabled = true;
          try {
            await window.agyAccountBridge.saveConfig({
              aiStudio: {
                enabled: true,
                mode: aiMode,
                model: iModel.value || cfg.aiStudio?.model || "",
              },
              chatgpt: {
                enabled: true,
                model: iGpt.value || cfg.chatgpt?.model || "",
                thinkingEffort: effortHost.childElementCount ? currentEffort : "",
              },
              claudeDesktop: {
                enabled: claudeCb.checked,
              },
              ...(iOpenCode.value ? {
                opencode: {
                  model: iOpenCode.value,
                  thinkingEffort: openCodeEffort,
                },
              } : {}),
            });
            await refreshConfigAndIdentity();
            statusLine.textContent =
              aiMode === "always"
                ? "Switched Gemini backend to Google AI Studio web session and updated backend settings."
                : "Saved Antigravity + web session fallback and Claude Desktop settings.";
          } catch (err) {
            statusLine.textContent = `Save failed: ${err?.message || err}`;
          } finally {
            aiSaveBtn.disabled = false;
          }
        });

        const addAiStudioBtn = document.createElement("button");
        addAiStudioBtn.type = "button";
        addAiStudioBtn.className = "agy-btn-secondary";
        addAiStudioBtn.textContent = "Link AI Studio";
        addAiStudioBtn.addEventListener("click", () => openAddAccountModal("aistudio"));

        const addChatGptBtn = document.createElement("button");
        addChatGptBtn.type = "button";
        addChatGptBtn.className = "agy-btn-secondary";
        addChatGptBtn.textContent = "Link ChatGPT";
        addChatGptBtn.addEventListener("click", () => openAddAccountModal("chatgpt"));

        aiBtnRow.appendChild(aiSaveBtn);
        aiBtnRow.appendChild(addAiStudioBtn);
        aiBtnRow.appendChild(addChatGptBtn);
        aiCard.appendChild(aiBtnRow);
        bodyArea.appendChild(aiCard);
      }
    }

    remoteBtn.addEventListener("click", () => {
      selectedMode = "remote";
      renderModeForm();
    });
    localBtn.addEventListener("click", () => {
      selectedMode = "local";
      renderModeForm();
    });
    renderModeForm();

    container.appendChild(srcCard);
    const browserCard = document.createElement("div");
    browserCard.className = "agy-card";
    const browserTitle = document.createElement("div");
    browserTitle.className = "agy-card-title";
    browserTitle.textContent = "Integrated Browser";
    const browserSub = document.createElement("div");
    browserSub.className = "agy-card-sub";
    browserSub.textContent = "Open websites inside Antigravity. For account sign-in, use the external Chrome option in Add Account.";
    browserCard.appendChild(browserTitle);
    browserCard.appendChild(browserSub);
    const browserRow = document.createElement("div");
    browserRow.className = "agy-btn-row";
    const browserOpen = document.createElement("button");
    browserOpen.type = "button";
    browserOpen.className = "agy-btn-primary";
    browserOpen.textContent = "Open Integrated Browser";
    browserOpen.addEventListener("click", () => openIntegratedBrowser("https://aistudio.google.com/"));
    const browserChatGpt = document.createElement("button");
    browserChatGpt.type = "button";
    browserChatGpt.className = "agy-btn-secondary";
    browserChatGpt.textContent = "Open ChatGPT";
    browserChatGpt.addEventListener("click", () => openIntegratedBrowser("https://chatgpt.com/"));
    browserRow.appendChild(browserOpen);
    browserRow.appendChild(browserChatGpt);
    browserCard.appendChild(browserRow);
    container.appendChild(browserCard);

    const threadsCard = document.createElement("div");
    threadsCard.className = "agy-card agy-project-threads-card";
    const threadsTitle = document.createElement("div");
    threadsTitle.className = "agy-card-title";
    threadsTitle.textContent = "Project threads";
    const threadsInfo = document.createElement("div");
    threadsInfo.className = "agy-card-sub";
    threadsInfo.textContent =
      "Reuse Claude, ChatGPT and OpenCode sessions by project folder. AI Studio keeps bounded conversation history.";
    const threadsControls = document.createElement("div");
    threadsControls.className = "agy-btn-row";
    const projectSelect = document.createElement("select");
    projectSelect.className = "agy-input agy-project-select";
    projectSelect.setAttribute("aria-label", "Chat On Steroids project folder");
    const bindFolderBtn = document.createElement("button");
    bindFolderBtn.type = "button";
    bindFolderBtn.className = "agy-btn-primary";
    bindFolderBtn.textContent = "Bind folder";
    const refreshThreadsBtn = document.createElement("button");
    refreshThreadsBtn.type = "button";
    refreshThreadsBtn.className = "agy-btn-secondary";
    refreshThreadsBtn.textContent = "Refresh";
    const threadsRows = document.createElement("div");
    threadsRows.className = "agy-project-thread-list";
    threadsControls.appendChild(projectSelect);
    threadsControls.appendChild(bindFolderBtn);
    threadsControls.appendChild(refreshThreadsBtn);
    threadsCard.appendChild(threadsTitle);
    threadsCard.appendChild(threadsInfo);
    threadsCard.appendChild(threadsControls);
    threadsCard.appendChild(threadsRows);
    container.appendChild(threadsCard);

    const showThreadMessage = (message) => {
      threadsRows.replaceChildren();
      const el = document.createElement("div");
      el.className = "agy-card-sub";
      el.textContent = message;
      threadsRows.appendChild(el);
    };
    const refreshProjectThreads = async () => {
      const folder = projectSelect.value;
      if (!folder) {
        showThreadMessage("Bind a folder to enable project-specific conversations.");
        return;
      }
      if (typeof window.agyAccountBridge?.getProjectThreads !== "function") {
        showThreadMessage("Restart Antigravity to enable project thread inspection.");
        return;
      }
      showThreadMessage("Reading project threads...");
      try {
        const res = await window.agyAccountBridge.getProjectThreads(folder);
        threadsRows.replaceChildren();
        const projectName = document.createElement("div");
        projectName.className = "agy-card-sub";
        projectName.textContent = String(res?.project?.name || folder);
        threadsRows.appendChild(projectName);
        for (const provider of ["claude", "chatgpt", "aistudio", "opencode", "antigravity", "goal"]) {
          const entries = Array.isArray(res?.providers?.[provider]) ? res.providers[provider] : [];
          const line = document.createElement("div");
          line.className = "agy-project-thread-row";
          const title = document.createElement("strong");
          title.textContent = provider === "aistudio" ? "AI Studio" : provider === "chatgpt"
            ? "ChatGPT" : provider === "opencode" ? "OpenCode" : provider === "claude"
              ? "Claude" : provider === "goal" ? "Goal" : "Antigravity";
          const detail = document.createElement("span");
          detail.textContent = entries.length
            ? `${entries.length} sticky thread${entries.length === 1 ? "" : "s"}` : "New thread on first call";
          line.appendChild(title);
          line.appendChild(detail);
          threadsRows.appendChild(line);
        }
      } catch (err) {
        showThreadMessage(err?.message || "Couldn't read project threads.");
      }
    };
    const loadRoots = async (wanted = "") => {
      if (typeof window.agyAccountBridge?.listProjectRoots !== "function") {
        showThreadMessage("Restart Antigravity to enable project binding.");
        return;
      }
      try {
        const { roots = [] } = await window.agyAccountBridge.listProjectRoots();
        projectSelect.replaceChildren();
        for (const root of roots) {
          if (!root || !root.path) continue;
          const option = document.createElement("option");
          option.value = root.path;
          option.textContent = root.name || root.path;
          option.title = root.path;
          projectSelect.appendChild(option);
        }
        if (wanted && roots.some((root) => root.path === wanted)) projectSelect.value = wanted;
        await refreshProjectThreads();
      } catch (err) {
        showThreadMessage(err?.message || "Couldn't load COS project folders.");
      }
    };
    bindFolderBtn.addEventListener("click", async () => {
      if (typeof window.agyAccountBridge?.bindProjectFolder !== "function") return;
      try {
        const result = await window.agyAccountBridge.bindProjectFolder({ register_cos_root: true });
        if (!result?.cancelled) await loadRoots(result?.project?.path || "");
      } catch (err) {
        showThreadMessage(err?.message || "Couldn't bind project folder.");
      }
    });
    refreshThreadsBtn.addEventListener("click", () => void loadRoots(projectSelect.value));
    projectSelect.addEventListener("change", () => void refreshProjectThreads());
    void loadRoots();
    return container;
  }

  // ---- Settings "Accounts" Tab & Content Pane Injection ----
  const SETTINGS_NAV_LABELS = new Set([
    "general",
    "application",
    "appearance",
    "shortcuts",
    "notifications",
    "models",
    "environment",
    "browser",
  ]);

  let cachedSettingsNavInfo = null;

  function findSettingsNavInfo(allowFullDocScan = true) {
    if (
      cachedSettingsNavInfo &&
      cachedSettingsNavInfo.listContainer?.isConnected &&
      (!cachedSettingsNavInfo.contentPane || cachedSettingsNavInfo.contentPane.isConnected)
    ) {
      return cachedSettingsNavInfo;
    }
    cachedSettingsNavInfo = null;

    const dialogs = document.querySelectorAll("[role='dialog'], [role='alertdialog']");
    if (dialogs.length === 0 && !allowFullDocScan) {
      return null;
    }
    const groups = new Map();
    const roots = dialogs.length > 0 ? Array.from(dialogs) : [document];
    const candidates = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll("button, [role='tab'], a, [role='button']")) {
        candidates.push(el);
      }
    }
    if (candidates.length === 0 && dialogs.length > 0 && allowFullDocScan) {
      for (const el of document.querySelectorAll("button, [role='tab'], a, [role='button']")) {
        candidates.push(el);
      }
    }
    for (const btn of candidates) {
      if (!(btn instanceof HTMLElement)) continue;
      const label = (btn.textContent || "").trim().toLowerCase();
      if (!SETTINGS_NAV_LABELS.has(label)) continue;
      if (
        btn.id === SETTINGS_TAB_ID ||
        btn.closest(
          `#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${MODELS_BROWSER_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}`
        )
      ) {
        continue;
      }
      // Walk up to 3 ancestor levels so buttons wrapped in <li> or <div> still group under their shared list container.
      let anc = btn.parentElement;
      for (let depth = 0; depth < 3 && anc; depth += 1) {
        if (!groups.has(anc)) groups.set(anc, []);
        const list = groups.get(anc);
        if (!list.some((x) => x.btn === btn)) {
          list.push({ btn, label });
        }
        anc = anc.parentElement;
      }
    }

    // Prefer the most specific (deepest) container that holds >= 3 vertically stacked settings nav buttons.
    const validContainers = [...groups.entries()]
      .filter(([, matched]) => matched.length >= 3)
      .sort((a, b) => {
        if (b[0].contains(a[0])) return -1;
        if (a[0].contains(b[0])) return 1;
        return b[1].length - a[1].length;
      });

    for (const [listContainer, matched] of validContainers) {
      const containerStyle = getComputedStyle(listContainer);
      if (containerStyle.flexDirection === "row") continue;

      const items = matched
        .map((m) => ({ ...m, rect: m.btn.getBoundingClientRect() }))
        .filter((m) => m.rect.width >= 50 && m.rect.height >= 16)
        .sort((a, b) => a.rect.top - b.rect.top);
      if (items.length < 3) continue;

      let verticalOk = true;
      for (let i = 1; i < items.length; i += 1) {
        if (
          Math.abs(items[i].rect.left - items[0].rect.left) > 20 ||
          items[i].rect.top <= items[i - 1].rect.top
        ) {
          verticalOk = false;
          break;
        }
      }
      if (!verticalOk) continue;

      // Pick an inactive sibling button so Accounts does not inherit active background highlight.
      const inactive =
        items.find((m) => m.label !== "general" && getComputedStyle(m.btn).backgroundColor === "rgba(0, 0, 0, 0)") ||
        items.find((m) => m.label === "browser") ||
        items.find((m) => m.label === "models") ||
        items[items.length - 1];

      let sidebarCol = listContainer;
      let modalRow = null;
      let contentPane = null;
      for (let depth = 0; depth < 8 && sidebarCol && sidebarCol.parentElement; depth += 1) {
        const parentEl = sidebarCol.parentElement;
        const sideRect = sidebarCol.getBoundingClientRect();
        for (const sibling of parentEl.children) {
          if (sibling === sidebarCol || sibling.id === ACCOUNTS_VIEW_ID) continue;
          const sibRect = sibling.getBoundingClientRect();
          if (sibRect.width > 280 && sibRect.left >= sideRect.right - 24) {
            modalRow = parentEl;
            contentPane = sibling;
            break;
          }
        }
        if (contentPane) break;
        sidebarCol = parentEl;
      }

      const browserItem = items.find((m) => m.label === "browser");
      const anchorItem = browserItem || items[items.length - 1];
      let insertAfterNode = anchorItem.btn;
      while (insertAfterNode.parentElement && insertAfterNode.parentElement !== listContainer) {
        insertAfterNode = insertAfterNode.parentElement;
      }

      const sampleBtn =
        (browserItem && getComputedStyle(browserItem.btn).backgroundColor === "rgba(0, 0, 0, 0)"
          ? browserItem.btn
          : null) || inactive.btn;
      let sampleItemNode = sampleBtn;
      while (sampleItemNode.parentElement && sampleItemNode.parentElement !== listContainer) {
        sampleItemNode = sampleItemNode.parentElement;
      }

      cachedSettingsNavInfo = {
        listContainer,
        insertAfterBtn: insertAfterNode,
        inactiveSampleBtn: sampleBtn,
        sampleItemNode,
        siblingBtns: items.map((m) => m.btn),
        sidebarCol,
        modalRow,
        contentPane,
      };
      return cachedSettingsNavInfo;
    }
    return null;
  }

  function renderAccountsViewContent() {
    const view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (!view) return;
    view.innerHTML = "";
    view.appendChild(
      buildAccountManagerContent({
        isSetupModal: false,
        onDone: () => renderAccountsViewContent(),
      })
    );
  }

  function buildModsManagerContent() {
    const wrap = document.createElement("div");
    wrap.className = "agy-panel-body";
    const hdr = document.createElement("div");
    hdr.className = "agy-section-title";
    hdr.textContent = "Mod Manager";
    wrap.appendChild(hdr);
    const sub = document.createElement("div");
    sub.className = "agy-panel-sub";
    sub.style.marginBottom = "12px";
    sub.textContent = "Toggle individual Antigravity patches and UI mods on the fly.";
    wrap.appendChild(sub);

    const mods = getModsState();
    for (const def of MOD_DEFINITIONS) {
      const card = document.createElement("div");
      card.className = "agy-card";
      card.style.display = "flex";
      card.style.alignItems = "center";
      card.style.justifyContent = "space-between";
      card.style.gap = "12px";
      card.style.marginBottom = "8px";

      const infoCol = document.createElement("div");
      const titleEl = document.createElement("div");
      titleEl.style.fontWeight = "600";
      titleEl.style.fontSize = "13px";
      titleEl.textContent = def.title;
      const descEl = document.createElement("div");
      descEl.style.fontSize = "12px";
      descEl.style.opacity = "0.78";
      descEl.textContent = def.description;
      infoCol.appendChild(titleEl);
      infoCol.appendChild(descEl);

      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = mods[def.id] !== false;
      toggle.style.width = "18px";
      toggle.style.height = "18px";
      toggle.style.cursor = "pointer";
      toggle.addEventListener("change", () => {
        void setModEnabled(def.id, toggle.checked);
      });

      card.appendChild(infoCol);
      card.appendChild(toggle);
      wrap.appendChild(card);
    }
    return wrap;
  }

  let modsTabActive = false;
  function renderModsViewContent() {
    const view = document.getElementById(MODS_VIEW_ID);
    if (!view) return;
    view.innerHTML = "";
    view.appendChild(buildModsManagerContent());
  }

  function showModsView(navInfo) {
    hideAccountsView();
    modsTabActive = true;
    const tabBtn = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "true");
    if (!navInfo?.modalRow || !navInfo?.contentPane) return;
    let view = document.getElementById(MODS_VIEW_ID);
    if (!view) {
      view = document.createElement("div");
      view.id = MODS_VIEW_ID;
    }
    navInfo.contentPane.style.display = "none";
    navInfo.contentPane.dataset.agyHiddenByMods = "1";
    navInfo.contentPane.after(view);
    view.hidden = false;
    renderModsViewContent();
  }

  function hideModsView() {
    modsTabActive = false;
    const tabBtn = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "false");
    const view = document.getElementById(MODS_VIEW_ID);
    if (view) view.hidden = true;
    for (const hidden of document.querySelectorAll("[data-agy-hidden-by-mods='1']")) {
      hidden.style.display = "";
      delete hidden.dataset.agyHiddenByMods;
    }
  }

  function showAccountsView(navInfo) {
    hideModsView();
    accountsTabActive = true;
    const tabBtn = document.getElementById(SETTINGS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "true");

    if (!navInfo?.modalRow || !navInfo?.contentPane) {
      openSetupModal(false);
      return;
    }

    let view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (!view) {
      view = document.createElement("div");
      view.id = ACCOUNTS_VIEW_ID;
    }
    navInfo.contentPane.style.display = "none";
    navInfo.contentPane.dataset.agyHiddenByAccounts = "1";
    navInfo.contentPane.after(view);
    view.hidden = false;
    renderAccountsViewContent();
  }

  function hideAccountsView() {
    accountsTabActive = false;
    const tabBtn = document.getElementById(SETTINGS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "false");
    const view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (view) view.hidden = true;
    for (const hidden of document.querySelectorAll("[data-agy-hidden-by-accounts='1']")) {
      hidden.style.display = "";
      delete hidden.dataset.agyHiddenByAccounts;
    }
  }

  const APPEARANCE_PANEL_ID = "agy-appearance-panel";
  const THEME_STORAGE_KEY = "agy.customTheme.v1";
  const THEME_STYLE_ID = "agy-theme-style";
  const LEGACY_THEME_STYLE_ID = "agy-custom-theme-style";
  let bgSearchQuery = "";
  let bgExpanded = false;
  let themeFilter = "all"; // "all" | "light" | "dark"
  let lastClickedSettingsTab = "";

  const AGY_THEME_PRESETS = [
    { name: "abstract", label: "Abstract", background: "#08080a", accent: "#f4f5f6", fg: "#f4f5f6", light: false },
    { name: "default", label: "Default", background: "#141418", accent: "#f4f5f6", fg: "#f3f3f7", light: false, native: true },
    { name: "pink", label: "Hot Pink", background: "#d9468f", accent: "#ff2e93", ribbon: "#ffffff", fg: "#ffffff", light: false },
    { name: "dark", label: "Dark", background: "#000000", accent: "#ffffff", fg: "#f2f2f2", light: false },
    { name: "light", label: "Light", background: "#f5f5f4", accent: "#111111", fg: "#111111", light: true },
    { name: "blue", label: "Blue", background: "#070b16", accent: "#5b8cff", fg: "#f2f2f2", light: false },
    { name: "amoled-blue", label: "AMOLED Blue", background: "#000000", accent: "#3b82f6", fg: "#f2f2f2", light: false },
    { name: "slate", label: "Slate", background: "#0f172a", accent: "#94a3b8", fg: "#e2e8f0", light: false },
    { name: "midnight", label: "Midnight", background: "#0a0f1e", accent: "#c7d2fe", fg: "#e6e9f5", light: false },
    { name: "ocean", label: "Ocean", background: "#06141d", accent: "#4cc9f0", fg: "#e3f4fb", light: false },
    { name: "nord", label: "Nord", background: "#2e3440", accent: "#88c0d0", fg: "#eceff4", light: false },
    { name: "tokyo", label: "Tokyo Night", background: "#1a1b26", accent: "#7aa2f7", fg: "#c0caf5", light: false },
    { name: "onedark", label: "One Dark", background: "#282c34", accent: "#61afef", fg: "#abb2bf", light: false },
    { name: "palenight", label: "Palenight", background: "#292d3e", accent: "#c792ea", fg: "#a6accd", light: false },
    { name: "dracula", label: "Dracula", background: "#282a36", accent: "#bd93f9", fg: "#f8f8f2", light: false },
    { name: "mocha", label: "Mocha", background: "#1e1e2e", accent: "#cba6f7", fg: "#cdd6f4", light: false },
    { name: "kanagawa", label: "Kanagawa", background: "#1f1f28", accent: "#957fb8", fg: "#dcd7ba", light: false },
    { name: "everforest", label: "Everforest", background: "#2d353b", accent: "#a7c080", fg: "#d3c6aa", light: false },
    { name: "gruvbox", label: "Gruvbox", background: "#282828", accent: "#fabd2f", fg: "#ebdbb2", light: false },
    { name: "ayu", label: "Ayu Mirage", background: "#1f2430", accent: "#ffcc66", fg: "#cccac2", light: false },
    { name: "rosepine", label: "Rose Pine", background: "#191724", accent: "#ebbcba", fg: "#e0def4", light: false },
    { name: "solarized", label: "Solarized", background: "#002b36", accent: "#2aa198", fg: "#93a1a1", light: false },
    { name: "monokai", label: "Monokai", background: "#272822", accent: "#a6e22e", fg: "#f8f8f2", light: false },
    { name: "forest", label: "Forest", background: "#0b1410", accent: "#7bd389", fg: "#e3efe6", light: false },
    { name: "terminal", label: "Terminal", background: "#000000", accent: "#33ff33", fg: "#c8ffc8", light: false },
    { name: "ember", label: "Ember", background: "#120c0a", accent: "#ff7a45", fg: "#f3ece8", light: false },
    { name: "crimson", label: "Crimson", background: "#120508", accent: "#e63946", fg: "#f7e8ea", light: false },
    { name: "cyberpunk", label: "Cyberpunk", background: "#0b0b14", accent: "#ff2a6d", fg: "#e8e8ff", light: false },
    { name: "synthwave", label: "Synthwave", background: "#241b3a", accent: "#ff7edb", fg: "#f4ecff", light: false },
    { name: "coffee", label: "Coffee", background: "#1b1512", accent: "#d4a373", fg: "#f1e9e2", light: false },
    { name: "sepia", label: "Sepia", background: "#f3ead8", accent: "#8a5a2b", fg: "#2b2118", light: true },
    { name: "lavender", label: "Lavender", background: "#f3f0fa", accent: "#6b4fbb", fg: "#221a33", light: true },
    { name: "mint", label: "Mint", background: "#eef7f2", accent: "#1f8a5b", fg: "#10261b", light: true },
    { name: "peach", label: "Peach", background: "#fff4ec", accent: "#d9532b", fg: "#33201a", light: true },
    { name: "nordlight", label: "Nord Light", background: "#eceff4", accent: "#5e81ac", fg: "#2e3440", light: true },
    { name: "christmas", label: "Christmas", background: "#0c1f17", accent: "#e23a3a", fg: "#fbf3e4", light: false },
    { name: "custom", label: "Custom", background: "#0b0b10", accent: "#f4f5f6", fg: "#f2f2f2", light: false },
  ];

  function getThemePresetsApi() {
    const api = window.__agyThemePresets;
    return api && typeof api === "object" ? api : null;
  }

  function getThemePresetsList() {
    const api = getThemePresetsApi();
    if (api) {
      if (Array.isArray(api.THEME_PRESETS) && api.THEME_PRESETS.length) return api.THEME_PRESETS;
      if (Array.isArray(api.PRESETS) && api.PRESETS.length) return api.PRESETS;
    }
    return AGY_THEME_PRESETS;
  }

  function canonicalizeThemeName(name) {
    const key = String(name || "default").trim().toLowerCase();
    const api = getThemePresetsApi();
    if (api && api.PRESET_ALIASES && api.PRESET_ALIASES[key]) {
      return api.PRESET_ALIASES[key];
    }
    return key;
  }

  function resolveThemePresetTokens(presetOrName, customOpts) {
    const api = getThemePresetsApi();
    if (api && typeof api.resolveThemeTokens === "function") {
      return api.resolveThemeTokens(presetOrName, customOpts);
    }
    const list = getThemePresetsList();
    const preset =
      presetOrName && typeof presetOrName === "object"
        ? presetOrName
        : list.find((t) => t.name === canonicalizeThemeName(presetOrName)) || list[0];
    const opts = customOpts && typeof customOpts === "object" ? customOpts : {};
    const isCustom = preset.name === "custom";
    const bgOverride = opts.bgOverride && /^#[0-9a-f]{6}$/i.test(opts.bgOverride) ? opts.bgOverride.toLowerCase() : "";
    const accentOverride =
      opts.accentOverride && /^#[0-9a-f]{6}$/i.test(opts.accentOverride) ? opts.accentOverride.toLowerCase() : "";
    const ribbonOverride =
      opts.ribbonOverride && /^#[0-9a-f]{6}$/i.test(opts.ribbonOverride) ? opts.ribbonOverride.toLowerCase() : "";
    const bg = bgOverride || (isCustom ? opts.customBg || preset.bg || preset.background : preset.bg || preset.background);
    const accent = accentOverride || (isCustom ? opts.customAccent || preset.accent : preset.accent);
    const ribbon = ribbonOverride || accent;
    const light = isCustom || Boolean(bgOverride) ? isLightHex(bg) : Boolean(preset.light);
    const fg = isCustom || Boolean(bgOverride) ? (light ? "#111111" : "#f2f2f2") : preset.fg || (light ? "#111111" : "#f2f2f2");
    return Object.assign({}, preset, {
      bg,
      background: bg,
      accent,
      ribbon,
      light,
      fg,
      fgMuted: preset.fgMuted || (light ? "#555555" : "#a0a0b0"),
      sidebar: preset.sidebar || bg,
      sidebarActive: preset.sidebarActive || accent,
      newChatBg: preset.newChatBg || accent,
      newChatBorder: preset.newChatBorder || accent,
      composerBg: preset.composerBg || bg,
      composerBorder: preset.composerBorder || (light ? "#d4d4d8" : "#30303d"),
      sshPillBg: preset.sshPillBg || bg,
      sshPillBorder: preset.sshPillBorder || accent,
      card: preset.card || bg,
      border: preset.border || (light ? "#d4d4d8" : "#30303d"),
    });
  }

  function isLightHex(hex) {
    const api = getThemePresetsApi();
    if (api && typeof api.isLightHex === "function") {
      return api.isLightHex(hex);
    }
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return false;
    const v = parseInt(m[1], 16);
    const r = ((v >> 16) & 255) / 255;
    const g = ((v >> 8) & 255) / 255;
    const b = (v & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
  }

  function loadCustomTheme() {
    try {
      const raw = window.localStorage?.getItem(THEME_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const canonical = canonicalizeThemeName(parsed.name);
          const list = getThemePresetsList();
          if (list.some((t) => t.name === canonical) || AGY_THEME_PRESETS.some((t) => t.name === parsed.name)) {
            const name = list.some((t) => t.name === canonical) ? canonical : parsed.name;
            return {
              name,
              customBg: /^#[0-9a-f]{6}$/i.test(parsed.customBg || "") ? parsed.customBg.toLowerCase() : "#0b0b10",
              customAccent: /^#[0-9a-f]{6}$/i.test(parsed.customAccent || "") ? parsed.customAccent.toLowerCase() : "#f4f5f6",
              accentOverride: /^#[0-9a-f]{6}$/i.test(parsed.accentOverride || "") ? parsed.accentOverride.toLowerCase() : "",
              bgOverride: /^#[0-9a-f]{6}$/i.test(parsed.bgOverride || "") ? parsed.bgOverride.toLowerCase() : "",
              ribbonOverride: /^#[0-9a-f]{6}$/i.test(parsed.ribbonOverride || "") ? parsed.ribbonOverride.toLowerCase() : "",
            };
          }
        }
      }
    } catch {}
    return {
      name: "default",
      customBg: "#0b0b10",
      customAccent: "#f4f5f6",
      accentOverride: "",
      bgOverride: "",
      ribbonOverride: "",
    };
  }

  function syncNativeThemeModeButton(light) {
    try {
      const targetWord = light ? "light" : "dark";
      const dialogs = document.querySelectorAll("[role='dialog']");
      for (const dlg of dialogs) {
        for (const btn of dlg.querySelectorAll("button, [role='radio'], [role='tab']")) {
          if (!(btn instanceof HTMLElement)) continue;
          if (btn.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
          const txt = (btn.textContent || "").trim().toLowerCase();
          const aria = (btn.getAttribute("aria-label") || "").trim().toLowerCase();
          const isMatch =
            txt === targetWord ||
            txt === `${targetWord} mode` ||
            txt === `${targetWord} theme` ||
            aria === targetWord ||
            aria === `${targetWord} mode` ||
            aria === `${targetWord} theme`;
          if (!isMatch) continue;
          const alreadyActive =
            btn.getAttribute("aria-checked") === "true" ||
            btn.getAttribute("aria-pressed") === "true" ||
            btn.getAttribute("aria-selected") === "true" ||
            btn.getAttribute("data-state") === "checked" ||
            btn.getAttribute("data-state") === "active";
          if (!alreadyActive) {
            btn.click();
          }
          return;
        }
      }
    } catch {}
  }

  function syncBackgroundThemeColors(themeCfg) {
    const engine = window.__agyBackgrounds;
    if (!engine || typeof engine.setConfig !== "function") return;
    const cfg = themeCfg || loadCustomTheme();
    const tokens = resolveThemePresetTokens(cfg.name, {
      customBg: cfg.customBg,
      customAccent: cfg.customAccent,
      accentOverride: cfg.accentOverride || "",
      bgOverride: cfg.bgOverride || "",
      ribbonOverride: cfg.ribbonOverride || "",
    });
    const accent = cfg.accentOverride || (tokens.native ? "#f4f5f6" : tokens.accent || "#f4f5f6");
    const bgColor = cfg.bgOverride || (!tokens.native ? tokens.bg || tokens.background || "" : "");
    const ribbonColor = cfg.ribbonOverride || (!tokens.native && tokens.ribbon ? tokens.ribbon : "");
    engine.setConfig({ accent, bgColor, ribbonColor });
  }

  function applyCustomTheme(themeCfg, opts = {}) {
    const root = document.documentElement;
    const legacyEl = document.getElementById(LEGACY_THEME_STYLE_ID);
    if (legacyEl) legacyEl.remove();
    let styleEl = document.getElementById(THEME_STYLE_ID);
    if (!themeCfg || (themeCfg.name === "default" && !themeCfg.accentOverride && !themeCfg.bgOverride)) {
      root.classList.remove("agy-custom-theme-active", "agy-custom-theme-light", "agy-custom-theme-dark", "agy-theme-light");
      root.removeAttribute("data-agy-theme");
      if (root.dataset.agyOrigThemeClass !== undefined) {
        root.classList.toggle("dark", root.dataset.agyOrigThemeClass === "dark");
        root.classList.toggle("light", root.dataset.agyOrigThemeClass === "light");
        delete root.dataset.agyOrigThemeClass;
      }
      if (root.dataset.agyOrigDataTheme !== undefined) {
        if (root.dataset.agyOrigDataTheme) root.setAttribute("data-theme", root.dataset.agyOrigDataTheme);
        else root.removeAttribute("data-theme");
        delete root.dataset.agyOrigDataTheme;
      }
      if (styleEl) styleEl.remove();
      syncThemeClass();
      if (opts.syncBg !== false) syncBackgroundThemeColors(themeCfg);
      return;
    }

    const api = getThemePresetsApi();
    const customOpts = {
      customBg: themeCfg.customBg,
      customAccent: themeCfg.customAccent,
      accentOverride: themeCfg.accentOverride || "",
      bgOverride: themeCfg.bgOverride || "",
      ribbonOverride: themeCfg.ribbonOverride || "",
    };
    const tokens = resolveThemePresetTokens(themeCfg.name, customOpts);
    const bg = tokens.bg || tokens.background || "#0b0b10";
    const accent = tokens.accent || "#9333ea";
    const light = Boolean(tokens.light);
    const fg = tokens.fg || (light ? "#111111" : "#f2f2f2");
    const accentFg = tokens.accentFg || (isLightHex(accent) ? "#111111" : "#ffffff");

    if (root.dataset.agyOrigThemeClass === undefined) {
      root.dataset.agyOrigThemeClass = root.classList.contains("dark")
        ? "dark"
        : root.classList.contains("light")
          ? "light"
          : "";
    }
    if (root.dataset.agyOrigDataTheme === undefined) {
      root.dataset.agyOrigDataTheme = root.getAttribute("data-theme") || "";
    }
    root.classList.add("agy-custom-theme-active");
    root.classList.toggle("agy-custom-theme-light", light);
    root.classList.toggle("agy-custom-theme-dark", !light);
    root.classList.toggle("agy-theme-light", light);
    root.classList.toggle("agy-theme-dark", !light);
    root.classList.remove(light ? "dark" : "light");
    root.classList.add(light ? "light" : "dark");
    root.setAttribute("data-theme", light ? "light" : "dark");
    root.setAttribute("data-agy-theme", tokens.name || themeCfg.name);

    if (opts.syncNative !== false) {
      syncNativeThemeModeButton(light);
    }

    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = THEME_STYLE_ID;
      document.head.appendChild(styleEl);
    }

    const bgActiveOverrideCss = `
html.agy-custom-theme-active.agy-bg-active,
html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active [data-theme] {
  --body-background: transparent !important;
  --background: transparent !important;
  --color-background: transparent !important;
  --shell: transparent !important;
  --shell-canvas: transparent !important;
  --bg-primary: transparent !important;
}
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass body,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [data-theme] {
  --sidebar: color-mix(in srgb, var(--agy-theme-sidebar, ${bg}) 60%, transparent) !important;
  --color-sidebar: color-mix(in srgb, var(--agy-theme-sidebar, ${bg}) 60%, transparent) !important;
  --sidebar-secondary: color-mix(in srgb, var(--agy-theme-sidebar-active, ${bg}) 64%, transparent) !important;
  --color-sidebar-secondary: color-mix(in srgb, var(--agy-theme-sidebar-active, ${bg}) 64%, transparent) !important;
  --card: color-mix(in srgb, var(--agy-theme-card, ${bg}) 68%, transparent) !important;
  --color-card: color-mix(in srgb, var(--agy-theme-card, ${bg}) 68%, transparent) !important;
  --secondary: color-mix(in srgb, var(--agy-theme-secondary, ${bg}) 66%, transparent) !important;
  --color-secondary: color-mix(in srgb, var(--agy-theme-secondary, ${bg}) 66%, transparent) !important;
}
`;

    if (api && typeof api.buildThemeCss === "function") {
      styleEl.textContent = api.buildThemeCss(tokens, customOpts) + bgActiveOverrideCss;
      tagThemeSurfaces(true);
      if (opts.syncBg !== false) syncBackgroundThemeColors(themeCfg);
      return;
    }

    styleEl.textContent = `
:root, html.agy-custom-theme-active {
  --agy-theme-bg: ${bg};
  --agy-theme-accent: ${accent};
  --agy-theme-fg: ${fg};
  --agy-theme-surface: color-mix(in srgb, ${bg} 92%, ${fg});
  --agy-theme-raised: color-mix(in srgb, ${bg} 86%, ${fg});
  --agy-theme-border: color-mix(in srgb, ${fg} 15%, transparent);
  --agy-m3-accent: ${accent} !important;
  --agy-m3-accent-fg: ${accentFg} !important;
  --agy-m3-text: ${fg} !important;
  --agy-m3-text-muted: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --agy-m3-surface: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --agy-m3-surface-subtle: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --agy-m3-input-bg: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --agy-m3-border: color-mix(in srgb, ${fg} 16%, transparent) !important;
  --body-background: ${bg} !important;
  --shell: ${bg} !important;
  --shell-canvas: ${bg} !important;
  --background: ${bg} !important;
  --color-background: ${bg} !important;
  --foreground: ${fg} !important;
  --color-foreground: ${fg} !important;
  --bg-primary: ${bg} !important;
  --bg-secondary: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --bg-tertiary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --bg-hover: color-mix(in srgb, ${fg} 8%, ${bg}) !important;
  --bg-input: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --text-primary: ${fg} !important;
  --text-secondary: color-mix(in srgb, ${fg} 78%, ${bg}) !important;
  --text-muted: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --primary: ${accent} !important;
  --color-primary: ${accent} !important;
  --primary-foreground: ${accentFg} !important;
  --color-primary-foreground: ${accentFg} !important;
  --cta: ${accent} !important;
  --cta-foreground: ${accentFg} !important;
  --accent-hover: color-mix(in srgb, ${accent} 26%, ${bg}) !important;
  --card: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --color-card: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --card-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --color-card-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --card-foreground: ${fg} !important;
  --popover: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --popover-foreground: ${fg} !important;
  --secondary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --color-secondary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --secondary-foreground: ${fg} !important;
  --color-secondary-foreground: ${fg} !important;
  --muted: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --color-muted: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --muted-foreground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --color-muted-foreground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --accent: color-mix(in srgb, ${accent} 18%, ${bg}) !important;
  --accent-foreground: ${fg} !important;
  --border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --color-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --input: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --ring: ${accent} !important;
  --sidebar: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --color-sidebar: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --sidebar-secondary: color-mix(in srgb, ${bg} 92%, ${fg}) !important;
  --color-sidebar-secondary: color-mix(in srgb, ${bg} 92%, ${fg}) !important;
  --sidebar-muted: color-mix(in srgb, ${fg} 55%, ${bg}) !important;
  --color-sidebar-muted: color-mix(in srgb, ${fg} 55%, ${bg}) !important;
  --sidebar-foreground: ${fg} !important;
  --sidebar-border: color-mix(in srgb, ${fg} 14%, transparent) !important;
  --vscode-editor-background: ${bg} !important;
  --vscode-sideBar-background: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --vscode-panel-background: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --vscode-titleBar-activeBackground: ${bg} !important;
  --vscode-menu-background: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --vscode-input-background: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --vscode-foreground: ${fg} !important;
  --vscode-descriptionForeground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --vscode-focusBorder: ${accent} !important;
  color-scheme: ${light ? "light" : "dark"};
}
html.agy-custom-theme-active:not(.agy-bg-active) body,
html.agy-custom-theme-active:not(.agy-bg-active) #root {
  background-color: ${bg};
  color: ${fg};
}
html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active #root {
  background-color: transparent !important;
  color: ${fg};
}
html.agy-custom-theme-active #agy-appearance-panel input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-settings-accounts-view input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-add-account-modal input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]) {
  background-color: var(--agy-m3-surface-subtle) !important;
  color: var(--agy-m3-text) !important;
  border-color: var(--agy-m3-border) !important;
}
html.agy-custom-theme-active .agy-btn-primary {
  background-color: ${accent} !important;
  color: ${accentFg} !important;
}
` + bgActiveOverrideCss;
  }

  let lastTagScanAt = 0;

  function tagThemeSurfaces(force = false) {
    const now = Date.now();
    if (!force && now - lastTagScanAt < 1500) return;
    lastTagScanAt = now;
    try {
      // Tag key Antigravity surfaces once so themePresets.js rules style them consistently
      // even when native elements omit aria-label or data-testid attributes.
      const hasNewChat = Boolean(document.querySelector("[data-agy-role='new-chat']"));
      const hasSshPill = Boolean(document.querySelector("[data-agy-role='ssh-pill']"));
      if (force || !hasNewChat || !hasSshPill) {
        const buttons = document.querySelectorAll("button:not([data-agy-role]), [role='button']:not([data-agy-role])");
        for (const el of buttons) {
          if (!(el instanceof HTMLElement)) continue;
          const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!txt || txt.length > 42) continue;
          const isNewChat = /^\+?\s*new conversation$/i.test(txt);
          const isSsh = !isNewChat && /^ssh:\s*\S+/i.test(txt);
          if (!isNewChat && !isSsh) continue;
          if (el.closest(`#${APPEARANCE_PANEL_ID}, #${ACCOUNTS_VIEW_ID}, #${MENU_ID}, #${SIDEBAR_PROFILE_BAR_ID}`)) continue;
          el.dataset.agyRole = isNewChat ? "new-chat" : "ssh-pill";
        }
      }

      // Batch getBoundingClientRect reads before DOM attribute writes to avoid layout thrashing.
      const composers = document.querySelectorAll(
        "textarea:not([data-agy-composer-checked='1']), [contenteditable='true']:not([data-agy-composer-checked='1'])"
      );
      const pendingBoxes = [];
      for (const input of composers) {
        if (!(input instanceof HTMLElement)) continue;
        if (input.closest("[role='dialog'], #agy-appearance-panel, #agy-settings-accounts-view, #agy-add-account-modal")) {
          input.dataset.agyComposerChecked = "1";
          continue;
        }
        const box =
          input.closest(".surface-composer-card") ||
          input.closest("[data-testid*='composer' i], form") ||
          input.parentElement?.parentElement;
        if (box instanceof HTMLElement && !box.dataset.agyRole) {
          pendingBoxes.push({ input, box });
        } else {
          input.dataset.agyComposerChecked = "1";
        }
      }
      if (pendingBoxes.length > 0) {
        const measured = pendingBoxes.map(({ input, box }) => ({
          input,
          box,
          rect: box.getBoundingClientRect(),
        }));
        for (const { input, box, rect } of measured) {
          if (rect.width >= 200 && rect.height >= 36 && rect.height <= 360) {
            box.dataset.agyRole = "composer";
            input.dataset.agyComposerChecked = "1";
          }
        }
      }

      // Tag composer submit/send buttons so bright themes never leave them harsh black.
      const composerCards = document.querySelectorAll(".surface-composer-card, [data-agy-role='composer']");
      for (const card of composerCards) {
        let taggedSubmit = Boolean(card.querySelector("[data-agy-role='composer-submit']"));
        const btns = Array.from(card.querySelectorAll("button:not([data-agy-role='composer-submit'])"));
        for (const btn of btns) {
          if (!(btn instanceof HTMLElement)) continue;
          const type = (btn.getAttribute("type") || "").toLowerCase();
          const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
          const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").toLowerCase();
          const txt = (btn.textContent || "").trim().toLowerCase();
          if (
            type === "submit" ||
            testId === "send-button" ||
            btn.classList.contains("agy-send-button") ||
            /\bsend\b|\bsubmit\b/.test(aria) ||
            txt === "send"
          ) {
            btn.dataset.agyRole = "composer-submit";
            taggedSubmit = true;
          }
        }
        if (!taggedSubmit && btns.length > 0) {
          for (let i = btns.length - 1; i >= 0; i--) {
            const btn = btns[i];
            if (!(btn instanceof HTMLElement)) continue;
            const txt = (btn.textContent || "").trim();
            if (txt.length > 0) continue;
            const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
            if (
              testId.includes("voice") ||
              testId.includes("cancel") ||
              btn.closest("[data-testid='voice-live-pill']")
            ) {
              continue;
            }
            const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").toLowerCase();
            if (/\bclose\b|\bremove\b|\bdelete\b|\bcancel\b|\bmic\b|\bvoice\b|\battach\b|\brecord\b/.test(aria)) continue;
            const rect = btn.getBoundingClientRect();
            const cs = getComputedStyle(btn);
            const br = parseFloat(cs.borderTopLeftRadius) || 0;
            const isCircular =
              rect.width >= 24 &&
              rect.width <= 48 &&
              Math.abs(rect.width - rect.height) <= 6 &&
              (br >= 12 || /\brounded-full\b/.test(btn.className || ""));
            if (isCircular) {
              btn.dataset.agyRole = "composer-submit";
              break;
            }
          }
        }
      }

      // Tag Settings search wrapper so CSS applies a single clean border and centered icon.
      const searchInputs = document.querySelectorAll(
        "input[data-settings-search='true'], input[data-testid='settings-search-input'], [role='dialog'] input[placeholder*='Search' i], [role='dialog'] input[type='search']"
      );
      for (const inp of searchInputs) {
        if (!(inp instanceof HTMLElement) || inp.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
        const wrap = inp.parentElement;
        if (wrap instanceof HTMLElement && !wrap.dataset.agyRole) {
          wrap.dataset.agyRole = "settings-search";
        }
      }
    } catch {}
  }

  function saveAndApplyCustomTheme(next) {
    try {
      window.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    applyCustomTheme(next, { syncNative: true, syncBg: true });
  }

  applyCustomTheme(loadCustomTheme(), { syncNative: false, syncBg: true });

  function isAppearancePaneActive(info) {
    if (!info || !info.contentPane || accountsTabActive) return false;
    if (lastClickedSettingsTab === "appearance") return true;
    const appBtn = info.siblingBtns?.find((b) => (b.textContent || "").trim().toLowerCase() === "appearance");
    if (appBtn) {
      if (
        appBtn.getAttribute("aria-selected") === "true" ||
        appBtn.getAttribute("data-state") === "active" ||
        appBtn.getAttribute("aria-current") === "page" ||
        appBtn.getAttribute("data-active") === "true"
      ) {
        return true;
      }
      const cls = String(appBtn.className || "").toLowerCase();
      if (cls.includes("active") || cls.includes("selected")) return true;
      const bg = getComputedStyle(appBtn).backgroundColor;
      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        return true;
      }
    }
    // Antigravity renders settings headings in divs/spans as well as h1-h3.
    const nodes = info.contentPane.querySelectorAll("h1, h2, h3, [role='heading'], div, span, label");
    let checked = 0;
    for (const el of nodes) {
      if (++checked > 120) break;
      if (el.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
      if (el.childElementCount > 0) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (
        txt === "appearance" ||
        txt === "theme" ||
        txt === "theme mode" ||
        txt === "dark theme" ||
        txt === "light theme" ||
        txt === "color theme" ||
        txt === "custom theme"
      ) {
        return true;
      }
    }
    return false;
  }

  const BG_PREVIEW_STYLES = {
    none: "linear-gradient(135deg, rgba(128,128,140,0.14) 0%, rgba(128,128,140,0.05) 100%)",
    "custom-wallpaper":
      "radial-gradient(circle at 75% 28%, rgba(251,191,36,0.75), transparent 42%), linear-gradient(160deg, #1e1b4b 0%, #7c3aed 48%, #f472b6 100%)",
    "acid-squares":
      "repeating-conic-gradient(from 0deg, rgba(163,230,53,0.45) 0% 25%, rgba(6,182,212,0.28) 0% 50%) 0 0 / 12px 12px, radial-gradient(circle at 30% 35%, #84cc16, #052e16 80%)",
    "aero-shards":
      "linear-gradient(125deg, #0c192c 0%, #0284c7 35%, rgba(224,242,254,0.85) 50%, #0369a1 64%, #082f49 100%)",
    antigravity:
      "radial-gradient(circle at 50% 50%, transparent 22%, rgba(168,85,247,0.85) 34%, rgba(56,189,248,0.55) 44%, transparent 56%), radial-gradient(circle at 20% 25%, #fff 1px, transparent 2px), #09071a",
    aurora:
      "radial-gradient(ellipse at 25% 25%, rgba(52,211,153,0.82), transparent 60%), radial-gradient(ellipse at 75% 30%, rgba(139,92,246,0.78), transparent 58%), linear-gradient(180deg, #07131f 0%, #0b1026 100%)",
    balatro:
      "conic-gradient(from 40deg at 50% 50%, #dc2626, #2563eb, #f59e0b, #7c3aed, #dc2626)",
    ballpit:
      "radial-gradient(circle at 24% 40%, #fb7185 0%, #be123c 18%, transparent 22%), radial-gradient(circle at 56% 58%, #38bdf8 0%, #0284c7 18%, transparent 22%), radial-gradient(circle at 78% 34%, #fbbf24 0%, #d97706 16%, transparent 20%), #111322",
    beams:
      "repeating-linear-gradient(118deg, transparent 0 10px, rgba(192,132,252,0.5) 10px 13px, rgba(255,255,255,0.75) 13px 15px, transparent 15px 26px), linear-gradient(180deg, #090812, #1b1035)",
    "color-bends":
      "linear-gradient(115deg, #ec4899 0%, #8b5cf6 32%, #06b6d4 66%, #f59e0b 100%)",
    "crt-warp":
      "repeating-linear-gradient(0deg, rgba(0,0,0,0.35) 0 2px, transparent 2px 4px), radial-gradient(ellipse at 50% 50%, #22c55e 0%, #0f766e 48%, #042f2e 100%)",
    "dark-veil":
      "radial-gradient(ellipse at 65% 35%, rgba(139,92,246,0.58), transparent 62%), radial-gradient(ellipse at 30% 75%, rgba(59,130,246,0.38), transparent 58%), #07070c",
    dither:
      "radial-gradient(rgba(255,255,255,0.3) 1px, transparent 1px) 0 0 / 4px 4px, linear-gradient(135deg, #3b0764 0%, #a21caf 50%, #1d4ed8 100%)",
    "dot-field":
      "radial-gradient(rgba(196,181,253,0.72) 1.2px, transparent 1.5px) 0 0 / 7px 7px, radial-gradient(circle at 50% 50%, rgba(124,58,237,0.75), #090915 72%)",
    "dot-grid":
      "radial-gradient(rgba(56,189,248,0.75) 1.3px, transparent 1.6px) 0 0 / 8px 8px, linear-gradient(145deg, #0f172a, #1e1b4b)",
    "faulty-terminal":
      "repeating-linear-gradient(0deg, rgba(0,0,0,0.42) 0 2px, transparent 2px 4px), linear-gradient(90deg, #052e16 0%, #16a34a 22%, #052e16 40%, #22c55e 68%, #022c22 100%)",
    ferrofluid:
      "radial-gradient(circle at 35% 45%, #e2e8f0 0%, #475569 24%, #09090b 54%), radial-gradient(circle at 72% 60%, #94a3b8 0%, #18181b 38%, #030712 72%)",
    "floating-lines":
      "repeating-linear-gradient(164deg, transparent 0 5px, rgba(56,189,248,0.68) 5px 6.5px, transparent 6.5px 11px), linear-gradient(135deg, #061326, #1e1b4b)",
    "flux-lines":
      "repeating-radial-gradient(circle at 50% 50%, rgba(232,121,249,0.55) 0 1.5px, transparent 1.5px 6px), linear-gradient(135deg, #1e1b4b, #312e81)",
    galaxy:
      "radial-gradient(circle at 20% 30%, #fff 1px, transparent 2px), radial-gradient(circle at 74% 26%, #fde68a 1.2px, transparent 2.2px), radial-gradient(circle at 52% 68%, #7dd3fc 1px, transparent 2px), radial-gradient(ellipse at 55% 45%, rgba(124,58,237,0.62), #050510 74%)",
    "ghost-fibers":
      "repeating-linear-gradient(142deg, transparent 0 4px, rgba(165,243,252,0.42) 4px 5px, transparent 5px 10px), radial-gradient(ellipse at 40% 50%, #1e293b, #090b14)",
    "gradient-ascii":
      "repeating-linear-gradient(90deg, rgba(16,185,129,0.32) 0 4px, transparent 4px 7px), repeating-linear-gradient(0deg, rgba(6,182,212,0.28) 0 4px, transparent 4px 7px), linear-gradient(135deg, #042f2e, #0f172a)",
    "gradient-blinds":
      "repeating-linear-gradient(90deg, rgba(255,255,255,0.2) 0 6px, rgba(0,0,0,0.28) 6px 12px), radial-gradient(circle at 55% 40%, #f472b6, #312e81 75%)",
    "gradient-waves":
      "linear-gradient(170deg, #1e1b4b 0%, #9333ea 45%, #fb7185 78%, #fde68a 100%)",
    grainient:
      "radial-gradient(circle at 25% 30%, #fb923c, transparent 58%), radial-gradient(circle at 78% 70%, #6366f1, transparent 60%), linear-gradient(135deg, #3b0764, #1e1b4b)",
    "grid-distortion":
      "linear-gradient(rgba(168,85,247,0.42) 1px, transparent 1px) 0 0 / 11px 11px, linear-gradient(90deg, rgba(45,212,191,0.42) 1px, transparent 1px) 0 0 / 11px 11px, #0f1021",
    "grid-motion":
      "repeating-linear-gradient(135deg, rgba(99,102,241,0.32) 0 8px, rgba(15,23,42,0.85) 8px 16px), radial-gradient(circle at 60% 45%, #818cf8, #0f172a 65%)",
    "grid-scan":
      "linear-gradient(180deg, transparent 40%, rgba(34,211,238,0.85) 48%, transparent 56%), linear-gradient(rgba(34,211,238,0.35) 1px, transparent 1px) 0 0 / 10px 10px, linear-gradient(90deg, rgba(34,211,238,0.35) 1px, transparent 1px) 0 0 / 10px 10px, #06121e",
    hyperspeed:
      "conic-gradient(from 0deg at 50% 50%, #090616 0deg, #ec4899 18deg, #090616 36deg, #38bdf8 82deg, #090616 108deg, #f59e0b 195deg, #090616 225deg, #a855f7 305deg, #090616 360deg)",
    iridescence:
      "linear-gradient(125deg, #f9a8d4 0%, #c4b5fd 28%, #93c5fd 54%, #6ee7b7 78%, #fde68a 100%)",
    "letter-glitch":
      "repeating-linear-gradient(90deg, rgba(34,197,94,0.45) 0 3px, rgba(6,182,212,0.3) 3px 6px, rgba(236,72,153,0.28) 6px 9px, transparent 9px 14px), #0a0c10",
    lightfall:
      "repeating-linear-gradient(90deg, transparent 0 8px, rgba(147,197,253,0.65) 8px 10px, transparent 10px 18px), linear-gradient(180deg, #1e1b4b, #020617)",
    lightning:
      "linear-gradient(128deg, #090b1a 38%, #38bdf8 48%, #ffffff 50%, #818cf8 53%, #090b1a 64%)",
    "light-pillar":
      "linear-gradient(90deg, #090714 18%, rgba(168,85,247,0.75) 42%, #fef08a 50%, rgba(168,85,247,0.75) 58%, #090714 82%)",
    "light-rays":
      "conic-gradient(from 140deg at 50% -10%, transparent 0deg, rgba(253,224,71,0.62) 22deg, transparent 40deg, rgba(255,255,255,0.5) 62deg, transparent 84deg), #111827",
    "light-tunnel":
      "repeating-radial-gradient(circle at 50% 50%, #38bdf8 0 2px, #312e81 2px 6px, #090718 6px 10px)",
    "line-waves":
      "repeating-linear-gradient(172deg, transparent 0 3px, rgba(196,181,253,0.55) 3px 4px, transparent 4px 8px), radial-gradient(ellipse at 50% 50%, rgba(168,85,247,0.45), #0c0a1a 75%)",
    "liquid-chrome":
      "linear-gradient(135deg, #111827 0%, #e5e7eb 28%, #374151 50%, #f9fafb 72%, #0f172a 100%)",
    "liquid-ether":
      "radial-gradient(circle at 30% 40%, #2dd4bf, transparent 55%), radial-gradient(circle at 72% 60%, #8b5cf6, transparent 58%), #0a1026",
    "magic-rings":
      "repeating-radial-gradient(circle at 50% 50%, transparent 0 4px, rgba(192,132,252,0.78) 4px 5.5px, transparent 5.5px 10px), #0d071c",
    "magnet-lines":
      "repeating-linear-gradient(45deg, rgba(96,165,250,0.55) 0 2px, transparent 2px 9px), radial-gradient(circle at 68% 45%, rgba(168,85,247,0.5), #0f172a 70%)",
    "micro-slats":
      "repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0 1px, transparent 1px 3px), linear-gradient(135deg, #0f172a 0%, #6366f1 50%, #0f172a 100%)",
    "molten-metal":
      "radial-gradient(circle at 35% 50%, #fde047 0%, #f97316 32%, #991b1b 65%, #1c0a0a 100%)",
    orb:
      "radial-gradient(circle at 50% 50%, #090714 26%, #c084fc 38%, #f472b6 48%, #38bdf8 56%, #090714 70%)",
    particles:
      "radial-gradient(circle at 22% 35%, #fde68a 1.5px, transparent 2.5px), radial-gradient(circle at 48% 62%, #93c5fd 1.8px, transparent 3px), radial-gradient(circle at 76% 32%, #f9a8d4 1.6px, transparent 2.8px), radial-gradient(circle at 64% 72%, #fff 1.2px, transparent 2px), #0b1020",
    "pattern-waves":
      "radial-gradient(rgba(255,255,255,0.28) 1px, transparent 1px) 0 0 / 5px 5px, linear-gradient(145deg, #312e81 0%, #9333ea 55%, #1e293b 100%)",
    "pixel-blast":
      "repeating-conic-gradient(rgba(244,114,182,0.35) 0% 25%, rgba(56,189,248,0.28) 0% 50%) 0 0 / 8px 8px, radial-gradient(circle at 50% 50%, #f59e0b, #1e1b4b 78%)",
    "pixel-snow":
      "radial-gradient(#ffffff 1.2px, transparent 1.5px) 0 0 / 12px 12px, radial-gradient(#bfdbfe 1px, transparent 1.3px) 6px 6px / 12px 12px, linear-gradient(180deg, #0f172a, #1e3a5f)",
    plasma:
      "radial-gradient(ellipse at 30% 35%, #ec4899, transparent 55%), radial-gradient(ellipse at 70% 65%, #f59e0b, transparent 55%), #2e1065",
    "plasma-wave":
      "linear-gradient(135deg, #090718 0%, #06b6d4 35%, #ec4899 65%, #090718 100%)",
    prism:
      "linear-gradient(120deg, #090910 26%, #ef4444 40%, #eab308 48%, #22c55e 54%, #3b82f6 60%, #a855f7 68%, #090910 82%)",
    "prismatic-burst":
      "conic-gradient(from 20deg at 35% 50%, #f43f5e, #f59e0b, #10b981, #3b82f6, #8b5cf6, #f43f5e)",
    radar:
      "conic-gradient(from 220deg at 50% 50%, rgba(34,197,94,0.82) 0deg, transparent 70deg), repeating-radial-gradient(circle at 50% 50%, transparent 0 5px, rgba(34,197,94,0.4) 5px 6px, transparent 6px 11px), #041c0d",
    "ripple-grid":
      "radial-gradient(circle at 50% 50%, rgba(56,189,248,0.6) 0 18%, transparent 24%, rgba(129,140,248,0.45) 36%, transparent 48%), linear-gradient(rgba(148,163,184,0.22) 1px, transparent 1px) 0 0 / 9px 9px, linear-gradient(90deg, rgba(148,163,184,0.22) 1px, transparent 1px) 0 0 / 9px 9px, #0b1120",
    scanner:
      "linear-gradient(180deg, transparent 42%, rgba(244,63,94,0.88) 49%, rgba(56,189,248,0.85) 53%, transparent 60%), repeating-linear-gradient(0deg, rgba(255,255,255,0.08) 0 1px, transparent 1px 3px), #0a0a12",
    "shape-grid":
      "repeating-linear-gradient(90deg, rgba(129,140,248,0.26) 0 1px, transparent 1px 12px), repeating-linear-gradient(0deg, rgba(129,140,248,0.26) 0 1px, transparent 1px 12px), radial-gradient(circle at 55% 45%, rgba(232,121,249,0.55), #111322 65%)",
    "shape-waves":
      "linear-gradient(140deg, #1e1b4b 0%, #6366f1 38%, #2dd4bf 72%, #0f172a 100%)",
    "side-rays":
      "conic-gradient(from 55deg at 0% 50%, transparent 0deg, rgba(56,189,248,0.65) 18deg, transparent 36deg, rgba(167,139,250,0.55) 56deg, transparent 78deg), #0c1222",
    silk:
      "linear-gradient(130deg, #1f1028 0%, #7e22ce 34%, #f472b6 54%, #4c1d95 76%, #130b1c 100%)",
    "sliced-waves":
      "repeating-linear-gradient(90deg, transparent 0 4px, rgba(56,189,248,0.55) 4px 7px, rgba(168,85,247,0.45) 7px 10px, transparent 10px 14px), #090b1a",
    "soft-aurora":
      "radial-gradient(ellipse at 30% 35%, rgba(167,243,208,0.72), transparent 60%), radial-gradient(ellipse at 72% 60%, rgba(196,181,253,0.72), transparent 60%), #171a2b",
    threads:
      "radial-gradient(circle at 22% 28%, rgba(244,245,246,0.55) 0 1px, transparent 2px), radial-gradient(circle at 78% 72%, rgba(244,245,246,0.45) 0 1px, transparent 2px), repeating-linear-gradient(155deg, transparent 0 5px, rgba(244,245,246,0.52) 5px 6px, rgba(212,212,216,0.28) 6px 7.5px, transparent 7.5px 12px), #08080a",
    topography:
      "repeating-radial-gradient(ellipse at 45% 55%, transparent 0 4px, rgba(52,211,153,0.55) 4px 5px, transparent 5px 10px), #071714",
    waves:
      "repeating-linear-gradient(168deg, rgba(59,130,246,0.42) 0 4px, rgba(30,58,138,0.55) 4px 9px), linear-gradient(180deg, #0b1120, #1d4ed8)",
    "web-threads":
      "radial-gradient(circle at 30% 40%, rgba(255,255,255,0.78) 0 2px, transparent 10px), radial-gradient(circle at 72% 55%, rgba(192,132,252,0.85) 0 2px, transparent 12px), repeating-linear-gradient(32deg, transparent 0 7px, rgba(167,139,250,0.4) 7px 8px, transparent 8px 15px), #0c081c",
  };

  function getBgPreviewStyle(opt, cfg) {
    if (opt.id === "custom-wallpaper" && cfg?.customMediaUrl && cfg.customMediaType !== "video") {
      return `url("${cfg.customMediaUrl.replace(/"/g, '\\"')}") center / cover no-repeat`;
    }
    return (
      BG_PREVIEW_STYLES[opt.id] ||
      "linear-gradient(135deg, #1e1b4b 0%, #6d28d9 52%, #0ea5e9 100%)"
    );
  }

  function renderAppearancePanel(panel) {
    const engine = window.__agyBackgrounds;
    const cfg = engine ? engine.getConfig() : null;
    const themeCfg = loadCustomTheme();
    panel.innerHTML = "";

    // 1. Compact Color Theme Strip (All / Light / Dark visual swatches)
    const themeHead = document.createElement("div");
    themeHead.className = "agy-ap-head";
    const themeTitle = document.createElement("div");
    themeTitle.className = "agy-bg-title";
    themeTitle.textContent = "Theme";
    const filterSeg = document.createElement("div");
    filterSeg.className = "agy-bg-seg";
    for (const [key, lbl] of [
      ["all", "All"],
      ["light", "Light"],
      ["dark", "Dark"],
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `agy-bg-seg-btn${themeFilter === key ? " is-active" : ""}`;
      btn.textContent = lbl;
      btn.addEventListener("click", () => {
        themeFilter = key;
        renderAppearancePanel(panel);
      });
      filterSeg.appendChild(btn);
    }
    themeHead.appendChild(themeTitle);
    themeHead.appendChild(filterSeg);
    panel.appendChild(themeHead);

    const themeGrid = document.createElement("div");
    themeGrid.className = "agy-theme-grid";
    const presetsList = getThemePresetsList();
    const customOpts = { customBg: themeCfg.customBg, customAccent: themeCfg.customAccent };
    for (const preset of presetsList) {
      if (themeFilter === "light" && !preset.light && preset.name !== "custom") continue;
      if (themeFilter === "dark" && preset.light) continue;
      const isSelected = canonicalizeThemeName(themeCfg.name) === preset.name;
      const t = resolveThemePresetTokens(preset, customOpts);
      const swatchBg = t.bg || t.background || "#141418";
      const swatchSidebar = t.sidebar || swatchBg;
      const swatchSidebarActive = t.sidebarActive || t.secondary || swatchBg;
      const swatchNewChatBg = t.newChatBg || t.accent || "#9333ea";
      const swatchNewChatBorder = t.newChatBorder || t.border || swatchNewChatBg;
      const swatchComposerBg = t.composerBg || t.card || swatchBg;
      const swatchComposerBorder = t.composerBorder || t.border || "rgba(128,128,140,0.35)";
      const swatchSshBg = t.sshPillBg || swatchSidebarActive;
      const swatchSshBorder = t.sshPillBorder || t.border || swatchSshBg;
      const swatchCard = t.card || swatchComposerBg;
      const swatchBorder = t.border || "rgba(128,128,140,0.28)";
      const swatchFg = t.fg || (t.light ? "#141414" : "#f3f3f7");
      const swatchFgMuted = t.fgMuted || swatchFg;
      const swatchAccent = t.accent || "#9333ea";

      const card = document.createElement("button");
      card.type = "button";
      card.className = `agy-theme-card${isSelected ? " is-selected" : ""}`;
      card.title = preset.label;
      card.style.setProperty("--swatch-bg", swatchBg);
      card.style.setProperty("--swatch-sidebar", swatchSidebar);
      card.style.setProperty("--swatch-sidebar-active", swatchSidebarActive);
      card.style.setProperty("--swatch-new-chat-bg", swatchNewChatBg);
      card.style.setProperty("--swatch-new-chat-border", swatchNewChatBorder);
      card.style.setProperty("--swatch-composer-bg", swatchComposerBg);
      card.style.setProperty("--swatch-composer-border", swatchComposerBorder);
      card.style.setProperty("--swatch-ssh-pill-bg", swatchSshBg);
      card.style.setProperty("--swatch-ssh-pill-border", swatchSshBorder);
      card.style.setProperty("--swatch-card", swatchCard);
      card.style.setProperty("--swatch-border", swatchBorder);
      card.style.setProperty("--swatch-fg", swatchFg);
      card.style.setProperty("--swatch-fg-muted", swatchFgMuted);
      card.style.setProperty("--swatch-accent", swatchAccent);

      const preview = document.createElement("div");
      preview.className = "agy-theme-preview";
      preview.innerHTML =
        '<div class="agy-theme-preview-rail">' +
          '<div class="agy-theme-preview-newchat"><span></span></div>' +
          '<div class="agy-theme-preview-row-active"></div>' +
          '<div class="agy-theme-preview-row-muted"></div>' +
          '<div class="agy-theme-preview-row-muted is-short"></div>' +
          '<div class="agy-theme-preview-ssh"></div>' +
        "</div>" +
        '<div class="agy-theme-preview-main">' +
          '<div class="agy-theme-preview-bubble">' +
            '<div class="agy-theme-preview-bar"></div>' +
            '<div class="agy-theme-preview-line"></div>' +
          "</div>" +
          '<div class="agy-theme-preview-composer">' +
            '<span class="agy-theme-preview-composer-line"></span>' +
            '<span class="agy-theme-preview-send"></span>' +
          "</div>" +
        "</div>";

      const metaTop = document.createElement("div");
      metaTop.className = "agy-theme-meta-top";
      const nameEl = document.createElement("span");
      nameEl.className = "agy-theme-name";
      nameEl.textContent = preset.label;
      const radio = document.createElement("span");
      radio.className = "agy-theme-radio";
      metaTop.appendChild(nameEl);
      metaTop.appendChild(radio);

      card.appendChild(preview);
      card.appendChild(metaTop);
      card.addEventListener("click", () => {
        saveAndApplyCustomTheme({
          ...themeCfg,
          name: preset.name,
          accentOverride: "",
          bgOverride: "",
          ribbonOverride: "",
        });
        renderAppearancePanel(panel);
      });
      themeGrid.appendChild(card);
    }
    panel.appendChild(themeGrid);

    // Fine-tuneable Colors section: Accent + Background + Ribbon / Shader
    const activeTokens = resolveThemePresetTokens(themeCfg.name, {
      customBg: themeCfg.customBg,
      customAccent: themeCfg.customAccent,
      accentOverride: themeCfg.accentOverride || "",
      bgOverride: themeCfg.bgOverride || "",
      ribbonOverride: themeCfg.ribbonOverride || "",
    });
    const presetsApi = getThemePresetsApi();
    const accentSwatches = presetsApi?.ACCENT_SWATCHES || [
      { name: "Abstract White", hex: "#f4f5f6" },
      { name: "Blue", hex: "#5b8cff" },
      { name: "Cyan", hex: "#4cc9f0" },
      { name: "Violet", hex: "#a855f7" },
      { name: "Pink", hex: "#ff2a6d" },
      { name: "Emerald", hex: "#7bd389" },
      { name: "Amber", hex: "#fabd2f" },
      { name: "Coral", hex: "#ff7a45" },
    ];
    const bgSwatches = presetsApi?.BG_SWATCHES || [
      { name: "Obsidian", hex: "#08080a" },
      { name: "Midnight Navy", hex: "#0a1026" },
      { name: "Deep Plum", hex: "#1a0e24" },
      { name: "Dark Rose", hex: "#2b1020" },
      { name: "Rose Pink", hex: "#f4a9c8" },
      { name: "Blush Pink", hex: "#ffd6e7" },
      { name: "Warm Cream", hex: "#f7f1e5" },
      { name: "Pure Black", hex: "#000000" },
    ];
    const ribbonSwatches = presetsApi?.RIBBON_SWATCHES || [
      { name: "Crisp White", hex: "#ffffff" },
      { name: "Soft Pink", hex: "#ff7eb6" },
      { name: "Hot Pink", hex: "#ff2a6d" },
      { name: "Cyan", hex: "#4cc9f0" },
      { name: "Violet", hex: "#a855f7" },
      { name: "Blue", hex: "#5b8cff" },
      { name: "Gold", hex: "#fbbf24" },
      { name: "Mint", hex: "#7bd389" },
    ];

    const normalizeHexInput = (val) => {
      const raw = String(val || "").trim().replace(/^#/, "");
      if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
      if (/^[0-9a-f]{3}$/i.test(raw)) {
        return `#${raw
          .split("")
          .map((c) => c + c)
          .join("")
          .toLowerCase()}`;
      }
      return null;
    };

    const colorsSection = document.createElement("div");
    colorsSection.className = "agy-colors-section";

    const colorsHead = document.createElement("div");
    colorsHead.className = "agy-colors-head";
    const colorsTitle = document.createElement("span");
    colorsTitle.className = "agy-colors-title";
    colorsTitle.textContent = "Colors";
    colorsHead.appendChild(colorsTitle);

    const hasAnyColorOverride = Boolean(
      themeCfg.accentOverride || themeCfg.bgOverride || themeCfg.ribbonOverride
    );
    if (hasAnyColorOverride) {
      const resetAllBtn = document.createElement("button");
      resetAllBtn.type = "button";
      resetAllBtn.className = "agy-bg-seg-btn agy-color-reset";
      resetAllBtn.textContent = "Reset all";
      resetAllBtn.addEventListener("click", () => {
        const cur = loadCustomTheme();
        saveAndApplyCustomTheme({
          ...cur,
          accentOverride: "",
          bgOverride: "",
          ribbonOverride: "",
        });
        renderAppearancePanel(panel);
      });
      colorsHead.appendChild(resetAllBtn);
    }
    colorsSection.appendChild(colorsHead);

    const buildColorRow = ({ role, label, activeHex, isOverridden, swatches, onApply, onReset }) => {
      const row = document.createElement("div");
      row.className = "agy-color-row";
      row.dataset.colorRole = role;

      const lbl = document.createElement("span");
      lbl.className = "agy-color-label";
      lbl.textContent = label;

      const controls = document.createElement("div");
      controls.className = "agy-color-controls";

      const swatchWrap = document.createElement("div");
      swatchWrap.className = "agy-color-swatches";
      const dotButtons = [];

      const pickerWrap = document.createElement("div");
      pickerWrap.className = "agy-color-picker-wrap";

      const swatchBtn = document.createElement("span");
      swatchBtn.className = "agy-color-swatch-btn";
      swatchBtn.title = `Pick ${label.toLowerCase()} color`;
      swatchBtn.style.backgroundColor = activeHex;

      const nativePicker = document.createElement("input");
      nativePicker.type = "color";
      nativePicker.className = "agy-color-native-input";
      nativePicker.setAttribute("aria-label", `${label} color picker`);
      nativePicker.dataset.colorPicker = role;
      nativePicker.value = /^#[0-9a-f]{6}$/i.test(activeHex) ? activeHex : "#ffffff";
      swatchBtn.appendChild(nativePicker);

      const hexInput = document.createElement("input");
      hexInput.type = "text";
      hexInput.className = "agy-color-hex-input";
      hexInput.setAttribute("aria-label", `${label} hex color`);
      hexInput.dataset.colorHex = role;
      hexInput.maxLength = 7;
      hexInput.spellcheck = false;
      hexInput.value = activeHex;

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "agy-bg-seg-btn agy-color-reset";
      resetBtn.dataset.colorReset = role;
      resetBtn.textContent = "Reset";
      resetBtn.style.display = isOverridden ? "" : "none";

      const syncRowVisuals = (hex, overridden) => {
        swatchBtn.style.backgroundColor = hex;
        if (nativePicker.value.toLowerCase() !== hex) nativePicker.value = hex;
        if (document.activeElement !== hexInput) hexInput.value = hex;
        for (const d of dotButtons) {
          d.classList.toggle("is-active", d.dataset.swatchHex === hex);
        }
        resetBtn.style.display = overridden ? "" : "none";
      };

      for (const sw of swatches) {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `agy-color-swatch${activeHex === sw.hex.toLowerCase() ? " is-active" : ""}`;
        dot.title = sw.name;
        dot.setAttribute("aria-label", `${label} ${sw.name}`);
        dot.dataset.swatchRole = role;
        dot.dataset.swatchHex = sw.hex.toLowerCase();
        dot.style.backgroundColor = sw.hex;
        dot.addEventListener("click", () => {
          const clean = sw.hex.toLowerCase();
          onApply(clean);
          syncRowVisuals(clean, true);
        });
        dotButtons.push(dot);
        swatchWrap.appendChild(dot);
      }

      nativePicker.addEventListener("input", () => {
        const clean = nativePicker.value.toLowerCase();
        onApply(clean);
        syncRowVisuals(clean, true);
      });

      hexInput.addEventListener("input", () => {
        const clean = normalizeHexInput(hexInput.value);
        if (!clean) return;
        onApply(clean);
        swatchBtn.style.backgroundColor = clean;
        nativePicker.value = clean;
        for (const d of dotButtons) {
          d.classList.toggle("is-active", d.dataset.swatchHex === clean);
        }
        resetBtn.style.display = "";
      });

      hexInput.addEventListener("blur", () => {
        const clean = normalizeHexInput(hexInput.value);
        if (clean) {
          hexInput.value = clean;
        } else {
          hexInput.value = nativePicker.value.toLowerCase();
        }
      });

      hexInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          hexInput.blur();
        }
      });

      resetBtn.addEventListener("click", () => {
        onReset();
        renderAppearancePanel(panel);
      });

      pickerWrap.appendChild(swatchBtn);
      pickerWrap.appendChild(hexInput);
      controls.appendChild(swatchWrap);
      controls.appendChild(pickerWrap);
      controls.appendChild(resetBtn);

      row.appendChild(lbl);
      row.appendChild(controls);
      return row;
    };

    const activeAccent = (themeCfg.accentOverride || activeTokens.accent || "#f4f5f6").toLowerCase();
    const activeBg = (themeCfg.bgOverride || activeTokens.bg || activeTokens.background || "#08080a").toLowerCase();
    const activeRibbon = (themeCfg.ribbonOverride || activeTokens.ribbon || activeAccent || "#ffffff").toLowerCase();

    colorsSection.appendChild(
      buildColorRow({
        role: "accent",
        label: "Accent",
        activeHex: activeAccent,
        isOverridden: Boolean(themeCfg.accentOverride),
        swatches: accentSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          const next = { ...cur, accentOverride: hex };
          if (next.name === "custom") next.customAccent = hex;
          saveAndApplyCustomTheme(next);
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, accentOverride: "" });
        },
      })
    );

    colorsSection.appendChild(
      buildColorRow({
        role: "bg",
        label: "Background",
        activeHex: activeBg,
        isOverridden: Boolean(themeCfg.bgOverride),
        swatches: bgSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          const next = { ...cur, bgOverride: hex };
          if (next.name === "custom") next.customBg = hex;
          saveAndApplyCustomTheme(next);
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, bgOverride: "" });
        },
      })
    );

    colorsSection.appendChild(
      buildColorRow({
        role: "ribbon",
        label: "Ribbon / Shader",
        activeHex: activeRibbon,
        isOverridden: Boolean(themeCfg.ribbonOverride),
        swatches: ribbonSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, ribbonOverride: hex });
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, ribbonOverride: "" });
        },
      })
    );

    panel.appendChild(colorsSection);

    if (!engine || !cfg) return;

    // 2. Compact Background & 63 Shaders Picker (with visual previews on every tile)
    const bgHead = document.createElement("div");
    bgHead.className = "agy-ap-head agy-ap-head-bg";
    const bgTitleWrap = document.createElement("div");
    bgTitleWrap.className = "agy-bg-title-wrap";
    const bgTitle = document.createElement("div");
    bgTitle.className = "agy-bg-title";
    bgTitle.textContent = "Background";
    bgTitleWrap.appendChild(bgTitle);

    const wallActions = document.createElement("div");
    wallActions.className = "agy-bg-inline";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*,video/*";
    fileInput.style.display = "none";
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (String(file.type || "").startsWith("video/")) {
        engine.setConfig({ id: "custom-wallpaper", customMediaUrl: URL.createObjectURL(file), customMediaType: "video" });
        renderAppearancePanel(panel);
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            engine.setConfig({ id: "custom-wallpaper", customMediaUrl: reader.result, customMediaType: "image" });
            renderAppearancePanel(panel);
          }
        };
        reader.readAsDataURL(file);
      }
    });

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "agy-bg-seg-btn is-active";
    uploadBtn.textContent = "Upload";
    uploadBtn.addEventListener("click", () => fileInput.click());

    const glassLbl = document.createElement("label");
    glassLbl.className = "agy-bg-check";
    const glassCb = document.createElement("input");
    glassCb.type = "checkbox";
    glassCb.checked = cfg.panelGlass !== false;
    glassCb.addEventListener("change", () => {
      engine.setConfig({ panelGlass: glassCb.checked });
    });
    glassLbl.appendChild(glassCb);
    glassLbl.appendChild(document.createTextNode("Glass"));

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "agy-bg-seg-btn";
    clearBtn.textContent = "Reset";
    clearBtn.style.display = cfg.id === "none" ? "none" : "";
    clearBtn.addEventListener("click", () => {
      engine.setConfig({ id: "none", customMediaUrl: "" });
      renderAppearancePanel(panel);
    });

    wallActions.appendChild(fileInput);
    wallActions.appendChild(uploadBtn);
    wallActions.appendChild(glassLbl);
    wallActions.appendChild(clearBtn);

    bgHead.appendChild(bgTitleWrap);
    bgHead.appendChild(wallActions);
    panel.appendChild(bgHead);

    const pointerRow = document.createElement("div");
    pointerRow.className = "agy-bg-row agy-bg-pointer-row";
    const pointerLbl = document.createElement("span");
    pointerLbl.className = "agy-bg-pointer-label";
    pointerLbl.textContent = "Pointer";
    const pointerSeg = document.createElement("div");
    pointerSeg.className = "agy-bg-seg";
    const curPointerMode = cfg.pointerMode || "subtle";
    const pointerModes = [
      ["off", "Off"],
      ["subtle", "Subtle"],
      ["normal", "Normal"],
      ["reactive", "Reactive"],
    ];
    for (const [modeKey, modeLabel] of pointerModes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `agy-bg-seg-btn${curPointerMode === modeKey ? " is-active" : ""}`;
      btn.dataset.pointerMode = modeKey;
      btn.textContent = modeLabel;
      btn.addEventListener("click", () => {
        engine.setConfig({ pointerMode: modeKey });
        for (const el of pointerSeg.querySelectorAll(".agy-bg-seg-btn")) {
          el.classList.toggle("is-active", el.dataset.pointerMode === modeKey);
        }
      });
      pointerSeg.appendChild(btn);
    }
    pointerRow.appendChild(pointerLbl);
    pointerRow.appendChild(pointerSeg);
    panel.appendChild(pointerRow);

    const urlRow = document.createElement("div");
    urlRow.className = "agy-ap-inputs";
    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.className = "agy-bg-input";
    urlInput.placeholder = "Wallpaper image/GIF/video URL...";
    urlInput.value = cfg.customMediaUrl && !cfg.customMediaUrl.startsWith("data:") ? cfg.customMediaUrl : "";
    urlInput.addEventListener("change", () => {
      const val = urlInput.value.trim();
      if (!val) return;
      const isVid = /\.(mp4|webm|ogg|mov)(\?|$)/i.test(val);
      engine.setConfig({ id: "custom-wallpaper", customMediaUrl: val, customMediaType: isVid ? "video" : "image" });
      renderAppearancePanel(panel);
    });

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "agy-bg-input";
    searchInput.placeholder = `Search ${engine.OPTIONS.length} shaders...`;
    searchInput.value = bgSearchQuery;

    urlRow.appendChild(urlInput);
    urlRow.appendChild(searchInput);
    panel.appendChild(urlRow);

    const grid = document.createElement("div");
    grid.className = "agy-bg-grid agy-bg-grid-compact";
    function populateBgGrid(query) {
      grid.innerHTML = "";
      const q = String(query || "").trim().toLowerCase();
      const curCfg = engine.getConfig();
      for (const opt of engine.OPTIONS) {
        if (q && !opt.title.toLowerCase().includes(q) && !opt.id.includes(q)) continue;
        const card = document.createElement("button");
        card.type = "button";
        card.className = `agy-bg-card${curCfg.id === opt.id ? " is-selected" : ""}`;
        card.dataset.bgId = opt.id;
        card.title = opt.description;

        const swatch = document.createElement("div");
        swatch.className = "agy-bg-preview";
        swatch.style.background = getBgPreviewStyle(opt, curCfg);
        card.appendChild(swatch);

        const nameEl = document.createElement("div");
        nameEl.className = "agy-bg-card-title";
        nameEl.textContent = opt.id === "custom-wallpaper" ? "Custom Wallpaper" : opt.title;
        card.appendChild(nameEl);

        card.addEventListener("click", () => {
          engine.setConfig({ id: opt.id });
          clearBtn.style.display = opt.id === "none" ? "none" : "";
          for (const el of grid.querySelectorAll(".agy-bg-card")) {
            el.classList.toggle("is-selected", el.dataset.bgId === opt.id);
          }
        });
        grid.appendChild(card);
      }
    }
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        bgSearchQuery = searchInput.value;
        populateBgGrid(bgSearchQuery);
      });
    }
    populateBgGrid(bgSearchQuery);
    panel.appendChild(grid);

    // 3. Collapsible "More options" so the main Appearance view stays compact
    const more = document.createElement("details");
    more.className = "agy-bg-more";
    const summary = document.createElement("summary");
    summary.textContent = "More options (dim, blur, performance)";
    more.appendChild(summary);

    const moreBody = document.createElement("div");
    moreBody.className = "agy-bg-controls";

    const dimRow = document.createElement("div");
    dimRow.className = "agy-bg-row";
    const dimLbl = document.createElement("span");
    dimLbl.textContent = `Dim (${Math.round(cfg.dim * 100)}%)`;
    const dimRange = document.createElement("input");
    dimRange.type = "range";
    dimRange.min = "0";
    dimRange.max = "90";
    dimRange.value = String(Math.round(cfg.dim * 100));
    dimRange.className = "agy-bg-range";
    dimRange.addEventListener("input", () => {
      const val = Number(dimRange.value) / 100;
      dimLbl.textContent = `Dim (${Math.round(val * 100)}%)`;
      engine.setConfig({ dim: val, dimExplicit: true });
    });
    dimRow.appendChild(dimLbl);
    dimRow.appendChild(dimRange);
    moreBody.appendChild(dimRow);

    const blurRow = document.createElement("div");
    blurRow.className = "agy-bg-row";
    const blurLbl = document.createElement("span");
    blurLbl.textContent = `Blur (${Math.round(cfg.panelBlur)}px)`;
    const blurRange = document.createElement("input");
    blurRange.type = "range";
    blurRange.min = "0";
    blurRange.max = "24";
    blurRange.value = String(Math.round(cfg.panelBlur));
    blurRange.className = "agy-bg-range";
    blurRange.addEventListener("input", () => {
      const val = Number(blurRange.value);
      blurLbl.textContent = `Blur (${val}px)`;
      engine.setConfig({ panelBlur: val });
    });
    blurRow.appendChild(blurLbl);
    blurRow.appendChild(blurRange);
    moreBody.appendChild(blurRow);

    const tierRow = document.createElement("div");
    tierRow.className = "agy-bg-row";
    const tierLbl = document.createElement("span");
    tierLbl.textContent = "Performance";
    const tierBtns = document.createElement("div");
    tierBtns.className = "agy-bg-seg";
    for (const [tierKey, tierMeta] of Object.entries(engine.TIERS)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `agy-bg-seg-btn${cfg.tier === tierKey ? " is-active" : ""}`;
      b.dataset.tierKey = tierKey;
      b.textContent = `${tierMeta.label}`;
      b.addEventListener("click", () => {
        engine.setConfig({ tier: tierKey });
        for (const el of tierBtns.querySelectorAll(".agy-bg-seg-btn")) {
          el.classList.toggle("is-active", el.dataset.tierKey === tierKey);
        }
      });
      tierBtns.appendChild(b);
    }
    tierRow.appendChild(tierLbl);
    tierRow.appendChild(tierBtns);
    moreBody.appendChild(tierRow);

    more.appendChild(moreBody);
    panel.appendChild(more);
  }

  const APPEARANCE_MODAL_BACKDROP_ID = "agy-appearance-modal-backdrop";

  function closeAppearanceModal() {
    const bd = document.getElementById(APPEARANCE_MODAL_BACKDROP_ID);
    if (bd) bd.remove();
  }

  function openAppearanceModal() {
    closeAppearanceModal();
    const info = findSettingsNavInfo();
    const appBtn = info?.siblingBtns?.find((b) => (b.textContent || "").trim().toLowerCase() === "appearance");
    if (appBtn) {
      appBtn.click();
    }
  }

  function findNativeSettingsHeaderBlock(contentPane, exactTitles) {
    const wanted = new Set(exactTitles.map((t) => String(t || "").trim().toLowerCase()));
    const isIgnored = (el) =>
      Boolean(
        el.closest(`#${APPEARANCE_PANEL_ID}`) ||
          el.closest(`#${MODELS_BROWSER_PANEL_ID}`) ||
          el.closest(`#${ACCOUNTS_VIEW_ID}`)
      );

    let headingEl = null;
    for (const el of contentPane.querySelectorAll("h1, h2, h3, [role='heading']")) {
      if (!(el instanceof HTMLElement) || isIgnored(el)) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (wanted.has(txt)) {
        headingEl = el;
        break;
      }
    }
    if (!headingEl) {
      for (const el of contentPane.querySelectorAll("div, span, p")) {
        if (!(el instanceof HTMLElement) || isIgnored(el)) continue;
        if (el.childElementCount > 0) continue;
        const txt = (el.textContent || "").trim().toLowerCase();
        if (wanted.has(txt)) {
          headingEl = el;
          break;
        }
      }
    }
    if (!headingEl) return null;

    let headerBlock = headingEl;
    let cur = headingEl;
    while (cur.parentElement && cur.parentElement !== contentPane && contentPane.contains(cur.parentElement)) {
      const parent = cur.parentElement;
      const siblings = Array.from(parent.children).filter(
        (c) =>
          c instanceof HTMLElement &&
          c.id !== APPEARANCE_PANEL_ID &&
          c.id !== MODELS_BROWSER_PANEL_ID &&
          c.id !== ACCOUNTS_VIEW_ID
      );
      if (siblings.length >= 2) {
        const nonHeadingSiblings = siblings.filter((s) => s !== cur);
        const parentHasCards = nonHeadingSiblings.some((s) => {
          const h = typeof s.getBoundingClientRect === "function" ? s.getBoundingClientRect().height : 0;
          return h > 72 || Boolean(s.querySelector("button, input, select, [role='switch'], [role='radiogroup']"));
        });
        if (parentHasCards) {
          headerBlock = cur;
          const next = cur.nextElementSibling;
          if (
            next instanceof HTMLElement &&
            next.id !== APPEARANCE_PANEL_ID &&
            next.id !== MODELS_BROWSER_PANEL_ID &&
            !next.querySelector("button, input, select, [role='switch'], [role='radiogroup']") &&
            (typeof next.getBoundingClientRect === "function" ? next.getBoundingClientRect().height : 0) <= 56 &&
            (next.textContent || "").trim().length > 0 &&
            (next.textContent || "").trim().length < 180
          ) {
            headerBlock = next;
          }
          return headerBlock;
        }
      }
      cur = parent;
      headerBlock = cur;
    }
    const nextDirect = headerBlock.nextElementSibling;
    if (
      nextDirect instanceof HTMLElement &&
      nextDirect.id !== APPEARANCE_PANEL_ID &&
      nextDirect.id !== MODELS_BROWSER_PANEL_ID &&
      !nextDirect.querySelector("button, input, select, [role='switch'], [role='radiogroup']") &&
      (typeof nextDirect.getBoundingClientRect === "function" ? nextDirect.getBoundingClientRect().height : 0) <= 56 &&
      (nextDirect.textContent || "").trim().length > 0 &&
      (nextDirect.textContent || "").trim().length < 180
    ) {
      headerBlock = nextDirect;
    }
    return headerBlock;
  }

  function insertPanelIntoNativeSettingsColumn(contentPane, panel, exactTitles) {
    const headerBlock = findNativeSettingsHeaderBlock(contentPane, exactTitles);
    if (headerBlock && headerBlock.parentElement && contentPane.contains(headerBlock)) {
      panel.removeAttribute("data-agy-prepended");
      headerBlock.insertAdjacentElement("afterend", panel);
      return true;
    }

    let container = contentPane;
    for (let d = 0; d < 4; d += 1) {
      const elChildren = Array.from(container.children).filter(
        (c) => c instanceof HTMLElement && c.id !== panel.id && c.tagName !== "BUTTON"
      );
      if (elChildren.length === 1 && elChildren[0].children.length >= 1) {
        container = elChildren[0];
        continue;
      }
      break;
    }
    panel.setAttribute("data-agy-prepended", "1");
    container.prepend(panel);
    return false;
  }

  function syncAppearancePanel(info) {
    const existing = document.getElementById(APPEARANCE_PANEL_ID);
    if (!info || !info.contentPane || !isAppearancePaneActive(info)) {
      if (existing) existing.remove();
      return;
    }
    if (existing && info.contentPane.contains(existing)) {
      if (existing.getAttribute("data-agy-prepended") === "1") {
        const headerBlock = findNativeSettingsHeaderBlock(info.contentPane, ["appearance"]);
        if (headerBlock && headerBlock.parentElement) {
          existing.removeAttribute("data-agy-prepended");
          headerBlock.insertAdjacentElement("afterend", existing);
        }
      }
      return;
    }
    if (existing) existing.remove();
    const panel = document.createElement("div");
    panel.id = APPEARANCE_PANEL_ID;
    insertPanelIntoNativeSettingsColumn(info.contentPane, panel, ["appearance"]);
    renderAppearancePanel(panel);
  }

  function isModelsPaneActive(info) {
    if (!info || !info.contentPane || accountsTabActive) return false;
    if (lastClickedSettingsTab === "models") return true;
    const modelsBtn = info.siblingBtns?.find((b) => (b.textContent || "").trim().toLowerCase() === "models");
    if (modelsBtn) {
      if (
        modelsBtn.getAttribute("aria-selected") === "true" ||
        modelsBtn.getAttribute("data-state") === "active" ||
        modelsBtn.getAttribute("aria-current") === "page" ||
        modelsBtn.getAttribute("data-active") === "true"
      ) {
        return true;
      }
      const cls = String(modelsBtn.className || "").toLowerCase();
      if (cls.includes("active") || cls.includes("selected")) return true;
      const bg = getComputedStyle(modelsBtn).backgroundColor;
      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        return true;
      }
    }
    const nodes = info.contentPane.querySelectorAll("h1, h2, h3, [role='heading'], div, span, label");
    let checked = 0;
    for (const el of nodes) {
      if (++checked > 120) break;
      if (el.closest(`#${MODELS_BROWSER_PANEL_ID}`) || el.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
      if (el.childElementCount > 0) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (
        txt === "models" ||
        txt === "ai models" ||
        txt === "language models" ||
        txt === "default model" ||
        txt === "model providers"
      ) {
        return true;
      }
    }
    return false;
  }

  function openIntegratedBrowser(targetUrl = "https://aistudio.google.com/") {
    if (typeof window.agyAccountBridge?.openBrowser === "function") {
      void window.agyAccountBridge.openBrowser(targetUrl).catch(() => window.open(targetUrl, "_blank"));
    } else {
      window.open(targetUrl, "_blank");
    }
  }

  const OVERVIEW_MENU_KEYWORDS = new Set([
    "overview",
    "sessions",
    "session",
    "conversations",
    "inbox",
    "workspaces",
    "workspace",
    "playground",
    "editor",
    "terminal",
    "knowledge",
    "settings",
    "agent manager",
    "mission control",
  ]);

  function isOverviewDropdownMenu(menu) {
    if (!(menu instanceof HTMLElement)) return false;
    if (menu.id === MENU_ID || menu.closest(`#${MENU_ID}`) || menu.closest("[role='dialog']")) {
      return false;
    }
    const items = Array.from(menu.querySelectorAll("[role='menuitem'], button, a")).filter(
      (el) => el instanceof HTMLElement && !el.hasAttribute("data-agy-overview-browser")
    );
    if (items.length === 0) return false;
    let keywordHits = 0;
    let hasOverviewItem = false;
    for (const item of items) {
      const txt = (item.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!txt || txt.length > 48) continue;
      if (txt === "browser" || txt === "integrated browser" || txt === "open browser") {
        return false;
      }
      if (txt === "overview" || txt.startsWith("overview ")) hasOverviewItem = true;
      if (OVERVIEW_MENU_KEYWORDS.has(txt)) keywordHits += 1;
    }
    if (hasOverviewItem || keywordHits >= 2) return true;
    // Also detect when an expanded trigger button labeled "Overview" opened this menu.
    const expandedTriggers = document.querySelectorAll("button[aria-expanded='true'], [role='button'][aria-expanded='true']");
    for (const trig of expandedTriggers) {
      const t = (trig.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (t.includes("overview")) {
        return true;
      }
    }
    return false;
  }

  function ensureOverviewDropdownBrowserButton() {
    const menus = document.querySelectorAll(
      "[role='menu'], [data-radix-menu-content], [data-slot='dropdown-menu-content']"
    );
    for (const menu of menus) {
      if (!(menu instanceof HTMLElement) || menu.id === MENU_ID) continue;
      if (menu.querySelector("[data-agy-overview-browser='1']")) continue;
      if (!isOverviewDropdownMenu(menu)) continue;

      const sampleItem =
        menu.querySelector("[role='menuitem']") ||
        menu.querySelector("button, a");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.setAttribute("data-agy-overview-browser", "1");
      btn.className = sampleItem?.className
        ? `${sampleItem.className} agy-overview-browser-native`
        : "agy-overview-browser-item";
      if (sampleItem?.className) {
        btn.style.width = "100%";
        btn.style.display = "flex";
        btn.style.alignItems = "center";
        btn.style.gap = "8px";
        btn.style.cursor = "pointer";
      }
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="9"></circle>' +
          '<path d="M3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"></path>' +
        "</svg>" +
        "<span>Browser</span>";
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        openIntegratedBrowser("https://aistudio.google.com/");
      });

      const listHost = sampleItem?.parentElement && menu.contains(sampleItem.parentElement)
        ? sampleItem.parentElement
        : menu;
      listHost.appendChild(btn);
    }
  }

  function isModelPickerPopup(menu) {
    if (!(menu instanceof HTMLElement)) return false;
    if (menu.id === MENU_ID || menu.closest("[role='dialog']")) return false;
    if (isOverviewDropdownMenu(menu)) return false;
    const ariaLabel = String(menu.getAttribute("aria-label") || "").toLowerCase();
    if (/mention|command|slash|file|symbol|conversation/.test(ariaLabel)) return false;
    const text = (menu.textContent || "").toLowerCase();
    // Never inject models into @-mention or /-command menus (conversation titles can contain "claude"/"gemini").
    if (/\bfiles\b|\bconversations\b|\bworkflows\b|\brules\b|\bmentions\b|\brecent chats\b/.test(text)) {
      return false;
    }
    const hasViewUsage = /\bview usage\b/.test(text);
    const hasModelFamily = /\bgemini\b|\bclaude\b|\bgpt[- ]?[0-9]|\bopus\b|\bsonnet\b|\bhaiku\b|\bastra\b|\bsol\b|\bterra\b|\bluna\b/.test(text);
    if (!hasModelFamily) return false;
    if (hasViewUsage) return true;
    // Without "View usage", require at least two distinct model-tier tokens so a single conversation
    // title mentioning "Claude" never triggers model injection.
    const hits = [
      /\bgemini\b/.test(text),
      /\bclaude\b|\bopus\b|\bsonnet\b/.test(text),
      /\bmedium\b|\bhigh\b|\blow\b|\bflash\b|\bpro\b/.test(text),
    ].filter(Boolean).length;
    return hits >= 2;
  }

  function makeChatGptEffortControl(model) {
    return makeProviderEffortControl("chatgpt", model);
  }

  // Grey/unusable items came from building foreign buttons. Clone a real,
  // ENABLED native picker row so each injected model is a genuine clickable item.
  function findNativePickerSampleItem(popup) {
    const candidates = popup.querySelectorAll("[role='menuitem'], [role='option']");
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest("[data-agy-provider-models='1']")) continue;
      if (
        el.getAttribute("aria-disabled") === "true" ||
        el.hasAttribute("disabled") ||
        el.hasAttribute("data-disabled")
      ) {
        continue;
      }
      return el;
    }
    return null;
  }

  function cloneNativePickerRow(sampleItem, label, iconSvg = "") {
    const node = sampleItem.cloneNode(true);
    for (const attr of ["id", "aria-selected", "aria-current", "data-state", "data-active", "data-disabled", "aria-disabled", "disabled", "data-highlighted"]) {
      node.removeAttribute(attr);
    }
    node.textContent = "";
    const inner = document.createElement("span");
    inner.className = "agy-picker-row-inner";
    if (iconSvg) {
      const iconWrap = document.createElement("span");
      iconWrap.className = "agy-picker-model-icon";
      iconWrap.setAttribute("aria-hidden", "true");
      iconWrap.innerHTML = iconSvg;
      inner.appendChild(iconWrap);
    }
    const labelSpan = document.createElement("span");
    labelSpan.className = "agy-picker-row-label";
    labelSpan.textContent = label;
    inner.appendChild(labelSpan);
    node.appendChild(inner);
    return node;
  }

  function buildProviderPickerSection(meta, models, popup, sampleItem) {
    const selectedId = getSelectedProviderModel(meta.id);
    const section = document.createElement("div");
    section.className = "agy-chatgpt-picker-group";
    section.setAttribute("data-agy-provider-section", meta.id);
    for (const m of models) {
      const displayLabel = formatModelDisplayName(m.label || m.id);
      const iconSvg = getModelFamilyIconSvg(meta.id, m.id, displayLabel);
      const row = cloneNativePickerRow(sampleItem, displayLabel, iconSvg);
      row.setAttribute("data-agy-provider-model", meta.id);
      row.setAttribute("data-model-id", m.id);
      row.setAttribute("tabindex", "0");
      if (selectedId === m.id) row.setAttribute("aria-selected", "true");
      row.addEventListener("pointerenter", () => {
        for (const sib of popup.querySelectorAll("[data-highlighted]")) {
          if (sib !== row) sib.removeAttribute("data-highlighted");
        }
        row.setAttribute("data-highlighted", "");
      });
      row.addEventListener("pointerleave", () => {
        row.removeAttribute("data-highlighted");
      });
      row.addEventListener(
        "click",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          selectProviderModel(meta.id, m.id);
          setActiveProviderModelOverride({
            provider: meta.id,
            modelId: m.id,
            label: displayLabel,
            updatedAt: Date.now(),
          });
          for (const sib of section.querySelectorAll("[data-agy-provider-model]")) {
            sib.setAttribute("aria-selected", sib === row ? "true" : "false");
          }
          section.querySelector(".agy-chatgpt-thinking-control")?.remove();
          const effortControl = makeProviderEffortControl(meta.id, m);
          if (effortControl) section.appendChild(effortControl);
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        },
        true
      );
      section.appendChild(row);
    }

    const selectedModel = models.find((model) => model.id === selectedId) || models[0];
    const effortControl = makeProviderEffortControl(meta.id, selectedModel);
    if (effortControl) section.appendChild(effortControl);
    return section;
  }

  function findViewUsageAnchor(popup, sampleItem) {
    const candidates = popup.querySelectorAll("button, a, [role='menuitem'], [role='option'], div, span");
    let viewUsageEl = null;
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest("[data-agy-provider-models='1']")) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (txt === "view usage") {
        viewUsageEl = el;
      }
    }
    if (!viewUsageEl) return null;
    let target = viewUsageEl;
    while (target.parentElement && target.parentElement !== popup && !target.parentElement.contains(sampleItem)) {
      target = target.parentElement;
    }
    if (target.previousElementSibling?.getAttribute("role") === "separator") {
      target = target.previousElementSibling;
    }
    return target;
  }

  function ensureChatGptModelPickerItems() {
    if (!isModEnabled("modelPicker")) {
      cleanupForeignModelPicker();
      return;
    }
    refreshProviderModelsIfNeeded();
    const enabledMap = loadProviderEnabledMap();
    const profiles = latestStatus?.profiles || [];
    const hasAccount = (id) => profiles.some((p) => p && p.hasCredentials && getProfileProviderId(p) === id);
    const hasChatGptModels = normalizeChatGptModelList(latestStatus?.chatgptModels).length > 0;

    const sections = [];
    for (const meta of PICKER_PROVIDER_META) {
      if (enabledMap[meta.id] === false) continue;
      const models = curateProviderModels(meta.id, getProviderModelsFromSnapshot(meta.id));
      if (models.length === 0) continue;
      // OpenCode is a keyless free service; the others require a signed-in account.
      if (meta.id !== "opencode" && !hasAccount(meta.id) && !(meta.id === "chatgpt" && hasChatGptModels)) continue;
      sections.push({ meta, models });
    }
    if (sections.length === 0) {
      for (const el of document.querySelectorAll("[data-agy-provider-models='1']")) el.remove();
      return;
    }

    const popups = document.querySelectorAll(
      "[role='listbox'], [role='menu'], [data-radix-menu-content], [data-slot='dropdown-menu-content']"
    );
    for (const popup of popups) {
      if (!isModelPickerPopup(popup)) continue;
      // Without an enabled native row to clone this is not the real model list; skip rather than inject dead buttons.
      const sampleItem = findNativePickerSampleItem(popup);
      if (!sampleItem) continue;
      // Give native picker rows that lack an icon a crisp model-family icon too.
      for (const nativeRow of popup.querySelectorAll("[role='menuitem'], [role='option']")) {
        if (!(nativeRow instanceof HTMLElement)) continue;
        if (nativeRow.closest("[data-agy-provider-models='1']")) continue;
        if (nativeRow.querySelector(".agy-picker-model-icon, svg, img")) continue;
        const rowTxt = (nativeRow.textContent || "").trim();
        if (!rowTxt || /^view usage$/i.test(rowTxt)) continue;
        const nativeIconSvg = getModelFamilyIconSvg("", "", rowTxt);
        if (!nativeIconSvg) continue;
        const iconWrap = document.createElement("span");
        iconWrap.className = "agy-picker-model-icon agy-native-picker-model-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.innerHTML = nativeIconSvg;
        nativeRow.insertBefore(iconWrap, nativeRow.firstChild);
      }
      const existingGroup = popup.querySelector("[data-agy-provider-models='1']");
      const viewUsageAnchor = findViewUsageAnchor(popup, sampleItem);
      if (existingGroup) {
        if (viewUsageAnchor && viewUsageAnchor.parentElement && existingGroup.previousElementSibling !== null) {
          const order = existingGroup.compareDocumentPosition(viewUsageAnchor);
          if (order & Node.DOCUMENT_POSITION_PRECEDING) {
            viewUsageAnchor.parentElement.insertBefore(existingGroup, viewUsageAnchor);
          }
        }
        continue;
      }

      const group = document.createElement("div");
      group.className = "agy-provider-picker-groups";
      group.setAttribute("data-agy-provider-models", "1");
      for (const { meta, models } of sections) {
        group.appendChild(buildProviderPickerSection(meta, models, popup, sampleItem));
      }
      if (!popup.dataset.agyNativeResetBound) {
        popup.dataset.agyNativeResetBound = "1";
        popup.addEventListener(
          "click",
          (ev) => {
            const target = ev.target instanceof Element ? ev.target.closest("[role='menuitem'], [role='option']") : null;
            if (!target || target.closest("[data-agy-provider-models='1']")) return;
            const txt = (target.textContent || "").trim().toLowerCase();
            if (txt === "view usage") return;
            setActiveProviderModelOverride(null);
          },
          true
        );
      }
      if (viewUsageAnchor && viewUsageAnchor.parentElement) {
        viewUsageAnchor.parentElement.insertBefore(group, viewUsageAnchor);
      } else {
        popup.appendChild(group);
      }
    }
  }

  function buildUsageProviderBlock(entry) {
    const block = document.createElement("div");
    block.className = "agy-chatgpt-usage-provider";

    const head = document.createElement("div");
    head.className = "agy-chatgpt-usage-head";
    const title = document.createElement("div");
    title.className = "agy-chatgpt-usage-title";
    title.innerHTML = getModelFamilyIconSvg(entry.id, "", entry.label);
    const titleLabel = document.createElement("span");
    titleLabel.textContent = entry.label;
    title.appendChild(titleLabel);
    const planEl = document.createElement("span");
    planEl.className = "agy-chatgpt-usage-plan";
    planEl.textContent = entry.plan || "";
    head.appendChild(title);
    head.appendChild(planEl);
    block.appendChild(head);

    if (entry.rows.length > 0) {
      const rows = document.createElement("div");
      rows.className = "agy-chatgpt-usage-rows";
      for (const b of entry.rows) {
        const row = document.createElement("div");
        row.className = "agy-chatgpt-usage-row";
        const top = document.createElement("div");
        top.className = "agy-chatgpt-usage-row-top";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = b.label;
        const metaSpan = document.createElement("span");
        metaSpan.className = "agy-chatgpt-usage-meta";
        const rt = formatResetShort(b.resetTime);
        metaSpan.textContent = rt && b.remainingText ? `${b.remainingText} · resets ${rt}` : b.remainingText || rt;
        top.appendChild(nameSpan);
        top.appendChild(metaSpan);
        row.appendChild(top);

        const track = document.createElement("div");
        track.className = "agy-usage-bar-track";
        const fill = document.createElement("div");
        fill.className = "agy-usage-bar-fill";
        const pctWidth =
          typeof b.remainingFraction === "number" && b.remainingFraction !== null
            ? Math.round(b.remainingFraction * 100)
            : 100;
        fill.style.width = `${pctWidth}%`;
        track.appendChild(fill);
        row.appendChild(track);
        rows.appendChild(row);
      }
      block.appendChild(rows);
    }
    return block;
  }

  function syncChatGptUsagePanel(info, anchorEl) {
    const existing = document.getElementById(CHATGPT_USAGE_PANEL_ID);
    if (!info || !info.contentPane || !isModelsPaneActive(info)) {
      if (existing) existing.remove();
      return;
    }
    refreshProviderModelsIfNeeded();
    const providerUsage = collectProviderUsage();
    const gptModels = getChatGptModelsFromSnapshot();
    if (providerUsage.length === 0 && gptModels.length === 0) {
      if (existing) existing.remove();
      return;
    }

    const panel = existing || document.createElement("div");
    panel.id = CHATGPT_USAGE_PANEL_ID;
    panel.className = "agy-card agy-chatgpt-usage-card";
    panel.innerHTML = "";

    for (const entry of providerUsage) {
      panel.appendChild(buildUsageProviderBlock(entry));
    }

    if (gptModels.length > 0) {
      const selectedId = getSelectedChatGptModel();
      const modelsWrap = document.createElement("div");
      modelsWrap.className = "agy-chatgpt-models-list";
      for (const m of gptModels) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `agy-chatgpt-model-chip${selectedId === m.id ? " is-selected" : ""}`;
        chip.dataset.modelId = m.id;
        const labelSpan = document.createElement("span");
        labelSpan.textContent = formatModelDisplayName(m.label || m.id);
        chip.innerHTML = OPENAI_LOGO_SVG;
        chip.appendChild(labelSpan);
        chip.addEventListener("click", () => {
          selectChatGptModel(m.id);
          for (const sib of modelsWrap.querySelectorAll(".agy-chatgpt-model-chip")) {
            sib.classList.toggle("is-selected", sib === chip);
          }
          panel.querySelector(".agy-chatgpt-thinking-control")?.remove();
          const effortControl = makeChatGptEffortControl(m);
          if (effortControl) panel.appendChild(effortControl);
        });
        modelsWrap.appendChild(chip);
      }
      panel.appendChild(modelsWrap);
      const currentModel = gptModels.find((model) => model.id === selectedId) || gptModels[0];
      const effortControl = makeChatGptEffortControl(currentModel);
      if (effortControl) panel.appendChild(effortControl);
    }

    if (!panel.isConnected || !info.contentPane.contains(panel)) {
      if (anchorEl && anchorEl.parentElement) {
        anchorEl.insertAdjacentElement("afterend", panel);
      } else {
        info.contentPane.appendChild(panel);
      }
    }
  }

  function syncModelsBrowserPanel(info) {
    const existing = document.getElementById(MODELS_BROWSER_PANEL_ID);
    if (!info || !info.contentPane || !isModelsPaneActive(info)) {
      if (existing) existing.remove();
      syncChatGptUsagePanel(info, null);
      return;
    }
    const modelsHeadings = ["models & usage", "models and usage", "models", "ai models", "language models"];
    if (existing && info.contentPane.contains(existing)) {
      if (existing.getAttribute("data-agy-prepended") === "1") {
        const headerBlock = findNativeSettingsHeaderBlock(info.contentPane, modelsHeadings);
        if (headerBlock && headerBlock.parentElement) {
          existing.removeAttribute("data-agy-prepended");
          headerBlock.insertAdjacentElement("afterend", existing);
        }
      }
      syncChatGptUsagePanel(info, existing);
      return;
    }
    if (existing) existing.remove();
    const panel = document.createElement("div");
    panel.id = MODELS_BROWSER_PANEL_ID;
    panel.className = "agy-models-browser-card";

    const copy = document.createElement("div");
    copy.className = "agy-models-browser-copy";
    const title = document.createElement("div");
    title.className = "agy-card-title";
    title.textContent = "Integrated Browser";
    const sub = document.createElement("div");
    sub.className = "agy-card-sub";
    sub.textContent = "Launch Google AI Studio or sign into model providers inside Antigravity.";
    copy.appendChild(title);
    copy.appendChild(sub);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "agy-btn-primary agy-models-browser-btn";
    btn.textContent = "Open Integrated Browser";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openIntegratedBrowser("https://aistudio.google.com/");
    });

    panel.appendChild(copy);
    panel.appendChild(btn);
    insertPanelIntoNativeSettingsColumn(info.contentPane, panel, modelsHeadings);
    syncChatGptUsagePanel(info, panel);
  }

  function removeInjectedAccountsTab() {
    const existingTab = document.getElementById(SETTINGS_TAB_ID);
    if (!existingTab) return;
    const wrapper = existingTab.closest("[data-agy-tab-wrapper='1']");
    if (wrapper) wrapper.remove();
    else existingTab.remove();
  }

  function buildClonedAccountsNavItem(info) {
    const sampleItem = info.sampleItemNode || info.inactiveSampleBtn;
    if (!sampleItem) {
      const fallback = document.createElement("button");
      fallback.id = SETTINGS_TAB_ID;
      fallback.type = "button";
      fallback.textContent = "Accounts";
      return { itemNode: fallback, tabBtn: fallback };
    }

    const clonedItem = sampleItem.cloneNode(true);
    let tabBtn = clonedItem;
    if (sampleItem !== info.inactiveSampleBtn) {
      clonedItem.setAttribute("data-agy-tab-wrapper", "1");
      const innerBtn = clonedItem.querySelector("button, [role='tab'], a, [role='button']");
      if (innerBtn instanceof HTMLElement) {
        tabBtn = innerBtn;
      }
    }

    tabBtn.id = SETTINGS_TAB_ID;
    if (tabBtn.tagName === "BUTTON") {
      tabBtn.setAttribute("type", "button");
    }
    tabBtn.removeAttribute("aria-selected");
    tabBtn.removeAttribute("aria-current");
    tabBtn.removeAttribute("data-state");
    tabBtn.removeAttribute("data-active");
    tabBtn.removeAttribute("data-agy-bound-tab-reset");
    tabBtn.setAttribute("data-agy-tab-active", accountsTabActive ? "true" : "false");

    // Replace the cloned label text node in-place so exact typography/padding/alignment is preserved.
    let replacedText = false;
    const walker = document.createTreeWalker(tabBtn, NodeFilter.SHOW_TEXT);
    let txtNode;
    while ((txtNode = walker.nextNode())) {
      if ((txtNode.nodeValue || "").trim()) {
        txtNode.nodeValue = "Accounts";
        replacedText = true;
        break;
      }
    }
    if (!replacedText) {
      tabBtn.textContent = "Accounts";
    }

    // If the cloned nav button includes an icon SVG, swap its inner paths to a matching account icon.
    const svg = tabBtn.querySelector("svg");
    if (svg) {
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.innerHTML =
        '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>' +
        '<circle cx="9" cy="7" r="4"/>' +
        '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/>' +
        '<path d="M16 3.13a4 4 0 0 1 0 7.75"/>';
    }

    return { itemNode: clonedItem, tabBtn };
  }

  function ensureSettingsAccountsTab(allowFullDocScan = true) {
    const info = findSettingsNavInfo(allowFullDocScan);
    const existingTab = document.getElementById(SETTINGS_TAB_ID);
    const legacyBgTab = document.getElementById("agy-settings-backgrounds-tab");
    if (legacyBgTab) legacyBgTab.remove();
    const legacyBgView = document.getElementById("agy-settings-backgrounds-view");
    if (legacyBgView) legacyBgView.remove();
    closeAppearanceModal();

    if (!info) {
      lastClickedSettingsTab = "";
      removeInjectedAccountsTab();
      const ap = document.getElementById(APPEARANCE_PANEL_ID);
      if (ap) ap.remove();
      const mb = document.getElementById(MODELS_BROWSER_PANEL_ID);
      if (mb) mb.remove();
      if (accountsTabActive) hideAccountsView();
      return;
    }

    if (!existingTab || !info.listContainer?.contains(existingTab)) {
      if (existingTab) removeInjectedAccountsTab();
      const { itemNode, tabBtn } = buildClonedAccountsNavItem(info);
      tabBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastClickedSettingsTab = "accounts";
        for (const sib of info.siblingBtns) {
          if (sib === tabBtn) continue;
          sib.setAttribute("aria-selected", "false");
          sib.removeAttribute("aria-current");
          sib.classList.remove("is-active");
        }
        const latest = findSettingsNavInfo() || info;
        showAccountsView(latest);
        syncAppearancePanel(latest);
        syncModelsBrowserPanel(latest);
      });
      if (info.insertAfterBtn && info.insertAfterBtn.parentElement === info.listContainer) {
        info.insertAfterBtn.insertAdjacentElement("afterend", itemNode);
      } else if (info.listContainer) {
        info.listContainer.appendChild(itemNode);
      }
    }

    // Also inject the Mods tab right after Accounts so every patch can be toggled live.
    const existingModsTab = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (!existingModsTab || !info.listContainer?.contains(existingModsTab)) {
      if (existingModsTab) existingModsTab.remove();
      const modsItemNode = info.sampleItemNode.cloneNode(true);
      const modsBtn =
        modsItemNode.matches("button, [role='tab'], a, [role='button']")
          ? modsItemNode
          : modsItemNode.querySelector("button, [role='tab'], a, [role='button']") || modsItemNode;
      modsBtn.id = SETTINGS_MODS_TAB_ID;
      modsBtn.setAttribute("data-agy-tab-active", modsTabActive ? "true" : "false");
      modsBtn.removeAttribute("aria-current");
      modsBtn.setAttribute("aria-selected", "false");
      modsBtn.classList.remove("is-active");
      const labelTarget = modsBtn.querySelector("span") || modsBtn;
      labelTarget.textContent = "Mods";
      modsBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastClickedSettingsTab = "mods";
        for (const sib of info.siblingBtns) {
          if (sib === modsBtn) continue;
          sib.setAttribute("aria-selected", "false");
          sib.removeAttribute("aria-current");
          sib.classList.remove("is-active");
        }
        const latest = findSettingsNavInfo() || info;
        showModsView(latest);
        syncAppearancePanel(latest);
        syncModelsBrowserPanel(latest);
      });
      const acctEl = document.getElementById(SETTINGS_TAB_ID);
      const acctItem = acctEl?.closest("li, div") && acctEl.parentElement === info.listContainer ? acctEl : acctEl?.parentElement;
      if (acctItem && acctItem.parentElement === info.listContainer) {
        acctItem.insertAdjacentElement("afterend", modsItemNode);
      } else if (info.listContainer) {
        info.listContainer.appendChild(modsItemNode);
      }
    }
    const mountedModsTab = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (mountedModsTab) {
      mountedModsTab.setAttribute("data-agy-tab-active", modsTabActive ? "true" : "false");
    }
    const mountedAccountsTab = document.getElementById(SETTINGS_TAB_ID);
    if (mountedAccountsTab) {
      mountedAccountsTab.setAttribute("data-agy-tab-active", accountsTabActive ? "true" : "false");
    }

    for (const sib of info.siblingBtns) {
      if (!sib.dataset.agyBoundTabReset) {
        sib.dataset.agyBoundTabReset = "1";
        sib.addEventListener("click", () => {
          lastClickedSettingsTab = (sib.textContent || "").trim().toLowerCase();
          hideAccountsView();
          hideModsView();
          requestAnimationFrame(() => {
            const latest = findSettingsNavInfo() || info;
            syncAppearancePanel(latest);
            syncModelsBrowserPanel(latest);
            scheduleDomScan();
          });
        });
      }
    }

    syncAppearancePanel(info);
    syncModelsBrowserPanel(info);
  }

  function openAccountsStandaloneOrSettings() {
    const info = findSettingsNavInfo();
    if (info) {
      showAccountsView(info);
    } else {
      openSetupModal(false);
    }
  }

  // ---- First-run / Unconfigured Setup Modal ----
  function openSetupModal(isFirstRun = true) {
    syncThemeClass();
    let backdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = SETUP_BACKDROP_ID;
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) {
          setupDismissed = true;
          closeSetupModal();
        }
      });
      document.body.appendChild(backdrop);
    }
    let modal = document.getElementById(SETUP_MODAL_ID);
    if (!modal) {
      modal = document.createElement("div");
      modal.id = SETUP_MODAL_ID;
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      backdrop.appendChild(modal);
    }
    modal.innerHTML = "";
    modal.appendChild(
      buildAccountManagerContent({
        isSetupModal: isFirstRun,
        onDone: () => {
          setupDismissed = true;
          closeSetupModal();
        },
      })
    );
    backdrop.hidden = false;
  }

  function closeSetupModal() {
    const backdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (backdrop) backdrop.hidden = true;
  }

  function isChatComposerTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    if (
      target.closest(`#${MENU_ID}`) ||
      target.closest(`#${ACCOUNTS_VIEW_ID}`) ||
      target.closest(`#${SETUP_BACKDROP_ID}`)
    ) {
      return false;
    }
    if (!target.matches("textarea, [contenteditable='true']")) return false;
    if (target.closest("[class*='setting' i]")) return false;
    const rect = target.getBoundingClientRect();
    return rect.width >= 150 && rect.height >= 18;
  }

  function onComposerInteract(ev) {
    if (setupDismissed) return;
    if (latestConfig?.accountMode !== "unconfigured") return;
    if (!isChatComposerTarget(ev.target)) return;
    openSetupModal(true);
  }

  // ---- Cleanup Legacy Elements & Main DOM Loop ----
  function removeLegacyPanels() {
    for (const oldId of ["agy-dual-usage-panel", "agy-account-trigger-pill", "agy-account-popover", CHAT_NOTE_ID]) {
      const el = document.getElementById(oldId);
      if (el) el.remove();
    }
  }

  function ensureWelcomeSyncButton() {
    const authedCount = (latestStatus?.profiles || []).filter((p) => p.hasCredentials).length;
    if (authedCount > 0) {
      const existing = document.getElementById("agy-welcome-sync-btn");
      if (existing) existing.remove();
      return;
    }
    if (document.getElementById("agy-welcome-sync-btn")) return;
    const btns = document.querySelectorAll("button, [role='button']");
    for (const b of btns) {
      if (!(b instanceof HTMLElement)) continue;
      if (b.closest(`#${MENU_ID}`) || b.closest(`#${SETUP_BACKDROP_ID}`)) continue;
      const txt = (b.textContent || "").trim().toLowerCase();
      if (txt === "continue with google" || txt === "sign in with google") {
        const syncQuick = document.createElement("button");
        syncQuick.id = "agy-welcome-sync-btn";
        syncQuick.type = "button";
        syncQuick.className = "agy-btn-secondary";
        syncQuick.style.marginTop = "10px";
        syncQuick.style.width = "100%";
        syncQuick.textContent = "Sync accounts from server (agentic-patches)";
        syncQuick.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          openSetupModal(true);
        });
        b.insertAdjacentElement("afterend", syncQuick);
        break;
      }
    }
  }

  function maybeOpenWelcomeSetupModal() {
    if (setupDismissed || hasAuthedProfiles()) return;
    ensureWelcomeSyncButton();
    if (latestConfig && latestConfig.accountMode !== "unconfigured") return;
    const authedCount = (latestStatus?.profiles || []).filter((p) => p.hasCredentials).length;
    if (authedCount > 0) return;
    const existingBackdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (existingBackdrop && !existingBackdrop.hidden) return;
    const pageText = (document.body?.textContent || "").toLowerCase();
    if (
      pageText.includes("welcome to antigravity") ||
      pageText.includes("continue with google") ||
      pageText.includes("sign in with google")
    ) {
      openSetupModal(true);
    }
  }

  function initRemoteCollabSync() {
    const bridge = window.agyRemoteSyncBridge;
    if (!bridge) {
      return { reposition: () => {}, cleanup: () => {} };
    }

    const COMPOSER_SELECTOR =
      "textarea, [contenteditable='true'][role='textbox'], .ProseMirror, [data-lexical-editor='true']";
    const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
    const ATTR_KEYS = ["data-conversation-id", "data-cascade-id", "data-thread-id"];

    let selfClientId = null;
    let applyingRemoteDraft = false;
    let applyingRemoteDraftUntil = 0;
    const lastLocalInputAt = new WeakMap();
    const lastAppliedRemoteText = new WeakMap();
    const validatedComposers = new WeakSet();
    const lastSentDraftByConv = new Map();
    const pendingSendTimers = new Map();
    const deferredApplyTimers = new WeakMap();
    const pillByKey = new Map(); // `${conversationId}:${clientId}` -> { el, composer, fadeTimer, removeTimer }
    let repositionRafId = 0;

    function isCollabComposer(el) {
      if (!(el instanceof HTMLElement)) return false;
      if (validatedComposers.has(el)) return true;
      if (
        el.closest(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${SETUP_BACKDROP_ID}, [class*='setting' i], [aria-label*='setting' i], .monaco-editor`)
      ) {
        return false;
      }
      if (el.classList.contains("inputarea")) return false;
      if (!el.matches(COMPOSER_SELECTOR)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 120 && rect.height >= 16) {
        validatedComposers.add(el);
        return true;
      }
      return false;
    }

    function listCollabComposers() {
      const out = [];
      for (const el of document.querySelectorAll(COMPOSER_SELECTOR)) {
        if (isCollabComposer(el)) out.push(el);
      }
      return out;
    }

    function extractUrlConversationIds() {
      const src = `${window.location.pathname || ""} ${window.location.hash || ""} ${window.location.search || ""}`;
      const matches = src.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
      if (!matches || matches.length === 0) return [];
      const seen = new Set();
      const out = [];
      for (const raw of matches) {
        const id = raw.toLowerCase();
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    }

    function resolveConversationId(el) {
      let node = el;
      while (node && node !== document.body && node !== document.documentElement) {
        for (const attr of ATTR_KEYS) {
          const val = node.getAttribute?.(attr);
          if (val && val.trim()) return val.trim().toLowerCase();
        }
        for (const probe of [node.id, node.getAttribute?.("data-testid")]) {
          if (!probe) continue;
          const m = UUID_RE.exec(probe);
          if (m) return m[1].toLowerCase();
        }
        node = node.parentElement;
      }
      const urlIds = extractUrlConversationIds();
      if (urlIds.length === 1) {
        return urlIds[0];
      }
      if (urlIds.length > 1) {
        const composers = listCollabComposers().sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          if (Math.abs(ra.left - rb.left) > 24) return ra.left - rb.left;
          return ra.top - rb.top;
        });
        const idx = composers.indexOf(el);
        if (idx >= 0 && idx < urlIds.length) {
          return urlIds[idx];
        }
      }
      return "active";
    }

    function findComposersForConversation(conversationId) {
      const all = listCollabComposers();
      if (all.length === 0) return [];
      const exact = all.filter((el) => resolveConversationId(el) === conversationId);
      if (exact.length > 0) return exact;
      if (conversationId === "active") {
        const focused = all.find((el) => el === document.activeElement || el.contains(document.activeElement));
        return [focused || all[0]];
      }
      return [];
    }

    function getComposerText(el) {
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        return el.value || "";
      }
      return (el.textContent || "").replace(/\r\n/g, "\n");
    }

    function getComposerSelection(el) {
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        return {
          selectionStart: el.selectionStart ?? 0,
          selectionEnd: el.selectionEnd ?? 0,
        };
      }
      return { selectionStart: 0, selectionEnd: 0 };
    }

    function applyComposerText(el, text) {
      if (getComposerText(el) === text) {
        lastAppliedRemoteText.set(el, text);
        return;
      }
      applyingRemoteDraft = true;
      applyingRemoteDraftUntil = Date.now() + 250;
      lastAppliedRemoteText.set(el, text);
      try {
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          if (desc && typeof desc.set === "function") {
            desc.set.call(el, text);
          } else {
            el.value = text;
          }
          try {
            el.dispatchEvent(
              new InputEvent("input", {
                bubbles: true,
                cancelable: true,
                data: text,
                inputType: "insertReplacementText",
              })
            );
          } catch {
            el.dispatchEvent(new Event("input", { bubbles: true }));
          }
        } else {
          // Lexical/ProseMirror contenteditable editors sync selection asynchronously;
          // use selectAll + delete before insertText so Lexical never appends duplicates.
          const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const wasFocusedInside = prevActive && (prevActive === el || el.contains(prevActive));
          const sel = window.getSelection?.();
          const savedRanges = [];
          if (!wasFocusedInside && sel && sel.rangeCount > 0) {
            for (let i = 0; i < sel.rangeCount; i += 1) {
              savedRanges.push(sel.getRangeAt(i).cloneRange());
            }
          }
          let updatedViaExec = false;
          try {
            el.focus({ preventScroll: true });
            document.execCommand("selectAll", false);
            document.execCommand("delete", false);
            if (getComposerText(el) !== "" && sel) {
              const range = document.createRange();
              range.selectNodeContents(el);
              sel.removeAllRanges();
              sel.addRange(range);
              document.execCommand("delete", false);
            }
            if (text !== "") {
              document.execCommand("insertText", false, text);
            }
            updatedViaExec = getComposerText(el) === text;
          } catch {}
          if (!updatedViaExec) {
            el.textContent = text;
            try {
              el.dispatchEvent(
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: true,
                  data: text,
                  inputType: "insertReplacementText",
                })
              );
            } catch {
              el.dispatchEvent(new Event("input", { bubbles: true }));
            }
          }
          if (!wasFocusedInside) {
            try {
              if (prevActive && document.contains(prevActive)) {
                prevActive.focus({ preventScroll: true });
              } else {
                el.blur();
              }
              if (sel && savedRanges.length > 0) {
                sel.removeAllRanges();
                for (const r of savedRanges) sel.addRange(r);
              }
            } catch {}
          }
        }
      } finally {
        applyingRemoteDraft = false;
      }
    }

    function positionPill(pill, composer) {
      if (!pill || !composer || !document.contains(composer)) {
        if (pill) pill.style.display = "none";
        return;
      }
      const rect = composer.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 10) {
        pill.style.display = "none";
        return;
      }
      pill.style.display = "inline-flex";
      const pRect = pill.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const left = Math.max(8, Math.min(rect.left, vw - Math.max(pRect.width, 140) - 8));
      const top = Math.max(8, rect.top - (pRect.height || 24) - 6);
      pill.style.left = `${Math.round(left)}px`;
      pill.style.top = `${Math.round(top)}px`;
    }

    function repositionAllPills() {
      if (pillByKey.size === 0) return;
      for (const [key, entry] of pillByKey.entries()) {
        if (!document.contains(entry.el)) {
          pillByKey.delete(key);
          continue;
        }
        positionPill(entry.el, entry.composer);
      }
    }

    function scheduleRepositionPills() {
      if (pillByKey.size === 0 || repositionRafId) return;
      repositionRafId = requestAnimationFrame(() => {
        repositionRafId = 0;
        repositionAllPills();
      });
    }

    function removePill(key) {
      const entry = pillByKey.get(key);
      if (!entry) return;
      if (entry.fadeTimer) clearTimeout(entry.fadeTimer);
      if (entry.removeTimer) clearTimeout(entry.removeTimer);
      entry.el.remove();
      pillByKey.delete(key);
    }

    function showTypingPill(composer, conversationId, clientId, clientLabel, previewText) {
      const key = `${conversationId}:${clientId}`;
      let entry = pillByKey.get(key);
      if (!entry || !document.contains(entry.el)) {
        const el = document.createElement("div");
        el.className = "agy-collab-typing-pill";
        const dot = document.createElement("span");
        dot.className = "agy-collab-typing-dot";
        const label = document.createElement("span");
        label.className = "agy-collab-typing-label";
        const preview = document.createElement("span");
        preview.className = "agy-collab-typing-preview";
        el.appendChild(dot);
        el.appendChild(label);
        el.appendChild(preview);
        document.body.appendChild(el);
        entry = { el, composer, fadeTimer: null, removeTimer: null, labelEl: label, previewEl: preview };
        pillByKey.set(key, entry);
      }
      entry.composer = composer;
      entry.el.removeAttribute("data-fading");
      entry.labelEl.textContent = `${clientLabel} is typing...`;
      if (previewText) {
        entry.previewEl.textContent = previewText;
        entry.previewEl.style.display = "";
      } else {
        entry.previewEl.textContent = "";
        entry.previewEl.style.display = "none";
      }
      positionPill(entry.el, composer);

      if (entry.fadeTimer) clearTimeout(entry.fadeTimer);
      if (entry.removeTimer) clearTimeout(entry.removeTimer);
      entry.fadeTimer = setTimeout(() => {
        entry.el.setAttribute("data-fading", "true");
        entry.removeTimer = setTimeout(() => removePill(key), 260);
      }, 4000);
    }

    function scheduleDeferredMirror(composer, text) {
      const prevTimer = deferredApplyTimers.get(composer);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        deferredApplyTimers.delete(composer);
        if (!document.contains(composer)) return;
        const lastTyped = lastLocalInputAt.get(composer) || 0;
        if (Date.now() - lastTyped >= 250) {
          applyComposerText(composer, text);
        }
      }, 300);
      deferredApplyTimers.set(composer, timer);
    }

    function handleIncomingDraft(event) {
      if (!event || typeof event !== "object") return;
      if (selfClientId && event.clientId && event.clientId === selfClientId) return;
      const conversationId = String(event.conversationId || "active");
      const clientId = String(event.clientId || "remote");
      const clientLabel = String(event.clientLabel || event.clientName || "Remote peer");
      const text = typeof event.text === "string" ? event.text : "";
      const typing = Boolean(event.typing);

      const targets = findComposersForConversation(conversationId);
      for (const composer of targets) {
        const lastTyped = lastLocalInputAt.get(composer) || 0;
        const isLocallyIdle = Date.now() - lastTyped >= 250;
        if (typing) {
          const preview = !isLocallyIdle && text ? `"${text.slice(-40)}"` : "";
          showTypingPill(composer, conversationId, clientId, clientLabel, preview);
        } else {
          removePill(`${conversationId}:${clientId}`);
        }

        if (isLocallyIdle) {
          applyComposerText(composer, text);
        } else {
          scheduleDeferredMirror(composer, text);
        }
      }
    }

    function handleRemoteEvent(event) {
      if (!event || typeof event !== "object") return;
      if (event.type === "draft") {
        handleIncomingDraft(event);
      } else if (event.type === "storage") {
        window.dispatchEvent(new CustomEvent("agy-remote-storage-sync", { detail: event }));
      }
    }

    function emitDraftDebounced(composer) {
      if (applyingRemoteDraft || Date.now() < applyingRemoteDraftUntil || typeof bridge.updateDraft !== "function") {
        return;
      }
      const curText = getComposerText(composer);
      if (lastAppliedRemoteText.get(composer) === curText) {
        return;
      }
      const conversationId = resolveConversationId(composer);
      lastLocalInputAt.set(composer, Date.now());

      const prev = pendingSendTimers.get(conversationId);
      if (prev) clearTimeout(prev);

      const timer = setTimeout(() => {
        pendingSendTimers.delete(conversationId);
        if (!document.contains(composer)) return;
        const text = getComposerText(composer);
        if (lastSentDraftByConv.get(conversationId) === text) return;
        lastSentDraftByConv.set(conversationId, text);
        const sel = getComposerSelection(composer);
        void Promise.resolve(
          bridge.updateDraft({
            conversationId,
            text,
            selectionStart: sel.selectionStart,
            selectionEnd: sel.selectionEnd,
            typing: text.length > 0,
          })
        ).catch(() => {});
      }, 15);
      pendingSendTimers.set(conversationId, timer);
    }

    function clearDraftOnSubmit(composer) {
      if (typeof bridge.updateDraft !== "function") return;
      const conversationId = resolveConversationId(composer);
      lastSentDraftByConv.set(conversationId, "");
      lastAppliedRemoteText.delete(composer);
      const prev = pendingSendTimers.get(conversationId);
      if (prev) {
        clearTimeout(prev);
        pendingSendTimers.delete(conversationId);
      }
      void Promise.resolve(
        bridge.updateDraft({
          conversationId,
          text: "",
          selectionStart: 0,
          selectionEnd: 0,
          typing: false,
        })
      ).catch(() => {});
    }

    function onDocInputOrKeyup(ev) {
      if (applyingRemoteDraft) return;
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isCollabComposer(composer)) return;
      emitDraftDebounced(composer);
    }

    function onDocKeyDown(ev) {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isCollabComposer(composer)) return;
      clearDraftOnSubmit(composer);
    }

    function onDocClick(ev) {
      const btn =
        ev.target instanceof Element
          ? ev.target.closest("button[type='submit'], button[aria-label*='send' i], button[aria-label*='submit' i], [data-testid*='send' i]")
          : null;
      if (!btn) return;
      if (btn.closest(`#${MENU_ID}`) || btn.closest(`#${ACCOUNTS_VIEW_ID}`) || btn.closest(`#${SETUP_BACKDROP_ID}`)) {
        return;
      }
      const pane = btn.closest("form, [data-conversation-id], [data-cascade-id], [data-thread-id]") || btn.parentElement?.parentElement;
      if (!pane) return;
      const composer = pane.querySelector(COMPOSER_SELECTOR);
      if (composer && isCollabComposer(composer)) {
        clearDraftOnSubmit(composer);
      }
    }

    document.addEventListener("input", onDocInputOrKeyup, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    document.addEventListener("click", onDocClick, true);
    window.addEventListener("resize", scheduleRepositionPills, { capture: true, passive: true });
    window.addEventListener("scroll", scheduleRepositionPills, { capture: true, passive: true });

    let unsubSync = null;
    if (typeof bridge.onEvent === "function") {
      unsubSync = bridge.onEvent((event) => {
        handleRemoteEvent(event);
      });
    }

    if (typeof bridge.getState === "function") {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!state || typeof state !== "object") return;
          if (state.clientId) selfClientId = state.clientId;
          const drafts = Array.isArray(state.drafts)
            ? state.drafts
            : state.drafts && typeof state.drafts === "object"
              ? Object.values(state.drafts)
              : [];
          for (const d of drafts) {
            if (d && typeof d === "object") {
              handleIncomingDraft({ type: "draft", ...d });
            }
          }
        })
        .catch(() => {});
    }

    return {
      reposition: repositionAllPills,
      cleanup: () => {
        if (repositionRafId) {
          cancelAnimationFrame(repositionRafId);
          repositionRafId = 0;
        }
        document.removeEventListener("input", onDocInputOrKeyup, true);
        document.removeEventListener("keydown", onDocKeyDown, true);
        document.removeEventListener("click", onDocClick, true);
        window.removeEventListener("resize", scheduleRepositionPills, true);
        window.removeEventListener("scroll", scheduleRepositionPills, true);
        if (unsubSync) {
          try {
            unsubSync();
          } catch {}
        }
        for (const timer of pendingSendTimers.values()) {
          clearTimeout(timer);
        }
        pendingSendTimers.clear();
        for (const key of [...pillByKey.keys()]) {
          removePill(key);
        }
      },
    };
  }

  const collabSync = initRemoteCollabSync();

  // ---- Onboarding, Terms ("One more thing"), NUX & Menu-Kickback Suppression ----
  const dismissedPopupEls = new WeakSet();
  let lastSyncedStorageEmail = null;
  let lastStorageSyncAt = 0;

  function hasAuthedProfiles() {
    if (!latestStatus) return false;
    if (typeof latestStatus.activeEmail === "string" && latestStatus.activeEmail.trim()) {
      return true;
    }
    const profiles = Array.isArray(latestStatus.profiles) ? latestStatus.profiles : [];
    return profiles.some((p) => p && p.hasCredentials);
  }

  function ensureOnboardingStorageAccepted(emailOverride = null) {
    const ns = window.nativeStorage;
    if (!ns || typeof ns.getItems !== "function" || typeof ns.updateItems !== "function") {
      return;
    }
    const targetEmail =
      (typeof emailOverride === "string" && emailOverride.trim()) ||
      (typeof latestStatus?.activeEmail === "string" && latestStatus.activeEmail.trim()) ||
      null;
    const now = Date.now();
    if (targetEmail === lastSyncedStorageEmail && now - lastStorageSyncAt < 3000) {
      return;
    }
    lastStorageSyncAt = now;
    void Promise.resolve(ns.getItems())
      .then((items) => {
        const cur = items && typeof items === "object" ? items : {};
        const patch = {};
        const desired = {
          "agy.onboarding.welcomeModalSeen": "true",
          "jetski.onboarding.cloudResourceDisclosureSeen": "true",
          "agy.workflows.deprecation_banner_dismissed": "true",
          "ide-install-wizard-shown": "true",
        };
        if (cur["agy.onboarding.lastLoginIsGcpTos"] !== "true" && cur["agy.onboarding.lastLoginIsGcpTos"] !== "false") {
          desired["agy.onboarding.lastLoginIsGcpTos"] = "false";
        }
        if (targetEmail) {
          desired["agy.onboarding.lastLoginUsername"] = targetEmail;
        }
        for (const [k, v] of Object.entries(desired)) {
          if (cur[k] !== v) {
            patch[k] = v;
          }
        }
        if (Object.keys(patch).length > 0) {
          lastSyncedStorageEmail = targetEmail;
          return ns.updateItems(patch);
        }
        lastSyncedStorageEmail = targetEmail;
        return undefined;
      })
      .catch(() => {});
  }

  function clickPopupButtonOnce(btn) {
    if (!(btn instanceof HTMLElement)) return false;
    if (dismissedPopupEls.has(btn)) return false;
    dismissedPopupEls.add(btn);
    try {
      btn.click();
      return true;
    } catch {
      return false;
    }
  }

  function isOwnPatchElement(el) {
    if (!(el instanceof HTMLElement)) return false;
    return Boolean(
      el.closest(`#${MENU_ID}`) ||
        el.closest(`#${SIDEBAR_PROFILE_BAR_ID}`) ||
        el.closest(`#${ACCOUNTS_VIEW_ID}`) ||
        el.closest(`#${SETUP_BACKDROP_ID}`) ||
        el.closest(`#${SETUP_MODAL_ID}`)
    );
  }

  function suppressIntrusivePopups() {
    // 1. Post-onboarding Terms modal ("One more thing to know before you start").
    const termsContinue = document.querySelector('[data-testid="post-onboarding-terms-continue"]');
    const termsBody = document.querySelector('[data-testid="post-onboarding-terms-body"]');
    if (termsContinue || termsBody) {
      lastStorageSyncAt = 0;
      ensureOnboardingStorageAccepted();
      if (termsContinue instanceof HTMLElement) {
        clickPopupButtonOnce(termsContinue);
      }
    }

    // 2. Post-onboarding Welcome modal.
    const welcomeModal = document.querySelector('[data-testid="post-onboarding-welcome-modal"]');
    if (welcomeModal instanceof HTMLElement) {
      lastStorageSyncAt = 0;
      ensureOnboardingStorageAccepted();
      const dismissBtn =
        welcomeModal.querySelector('button[data-autofocus="true"]') ||
        welcomeModal.querySelector("button:last-of-type");
      if (dismissBtn instanceof HTMLElement) {
        clickPopupButtonOnce(dismissBtn);
      }
    }

    // 3. Always-mounted Cascade NUX promo modals (never touch inline non-modal cards).
    const modalNuxCards = document.querySelectorAll(
      '[data-modal-shell] [data-testid="nux-card"], [role="dialog"] [data-testid="nux-card"]'
    );
    for (const card of modalNuxCards) {
      if (!(card instanceof HTMLElement) || isOwnPatchElement(card)) continue;
      const closeBtn = card.querySelector('button[type="button"][aria-label], button[aria-label*="close" i]');
      if (closeBtn instanceof HTMLElement) {
        clickPopupButtonOnce(closeBtn);
      }
    }

    // 4. Text fallback if Antigravity renames the post-onboarding terms data-testid.
    const dialogs = document.querySelectorAll('[data-modal-shell], [role="dialog"]');
    for (const dlg of dialogs) {
      if (!(dlg instanceof HTMLElement) || isOwnPatchElement(dlg) || dismissedPopupEls.has(dlg)) continue;
      const text = (dlg.textContent || "").toLowerCase();
      if (
        (text.includes("one more thing") && text.includes("before you start")) ||
        (text.includes("terms of use") && text.includes("telemetry") && dlg.querySelector('a[href*="antigravity.google/terms"]'))
      ) {
        dismissedPopupEls.add(dlg);
        lastStorageSyncAt = 0;
        ensureOnboardingStorageAccepted();
        const btns = dlg.querySelectorAll("button");
        for (const b of btns) {
          if (!(b instanceof HTMLElement)) continue;
          const label = (b.textContent || "").trim().toLowerCase();
          if (label === "continue" || label === "accept" || label === "i agree" || label === "got it" || label === "get started") {
            clickPopupButtonOnce(b);
            break;
          }
        }
      }
    }
  }

  function initOnboardingRouteGuard() {
    let lastWorkspaceRoute =
      window.location.pathname && window.location.pathname !== "/onboarding"
        ? `${window.location.pathname}${window.location.search || ""}${window.location.hash || ""}`
        : "/";
    let lastRecoveryAt = 0;

    function parseSafeTarget(rawUrl) {
      try {
        const u = new URL(String(rawUrl || ""), window.location.origin);
        return u;
      } catch {
        return null;
      }
    }

    function resolveRecoveryRoute(onboardingUrl) {
      const parsed = parseSafeTarget(onboardingUrl);
      const redir = parsed?.searchParams?.get("redirect");
      if (redir && redir.startsWith("/") && !redir.startsWith("//") && !redir.startsWith("/onboarding")) {
        return redir;
      }
      return lastWorkspaceRoute && !lastWorkspaceRoute.startsWith("/onboarding") ? lastWorkspaceRoute : "/";
    }

    const origPushState = window.history.pushState.bind(window.history);
    const origReplaceState = window.history.replaceState.bind(window.history);

    function guardUrl(url) {
      if (url == null) return url;
      const parsed = parseSafeTarget(url);
      if (!parsed || parsed.origin !== window.location.origin) return url;
      if (parsed.pathname === "/onboarding") {
        if (!window.__agyAllowManualSignIn && hasAuthedProfiles()) {
          return resolveRecoveryRoute(parsed.href);
        }
        return url;
      }
      lastWorkspaceRoute = `${parsed.pathname}${parsed.search || ""}${parsed.hash || ""}`;
      return url;
    }

    window.history.pushState = function patchedPushState(state, unused, url) {
      return origPushState(state, unused, guardUrl(url));
    };
    window.history.replaceState = function patchedReplaceState(state, unused, url) {
      return origReplaceState(state, unused, guardUrl(url));
    };

    function recoverIfStuck() {
      if (window.location.pathname !== "/onboarding") {
        lastWorkspaceRoute = `${window.location.pathname}${window.location.search || ""}${window.location.hash || ""}`;
        return;
      }
      if (window.__agyAllowManualSignIn || !hasAuthedProfiles()) return;
      const now = Date.now();
      if (now - lastRecoveryAt < 1500) return;
      lastRecoveryAt = now;
      ensureOnboardingStorageAccepted();
      const target = resolveRecoveryRoute(window.location.href);
      try {
        origReplaceState(window.history.state, "", target);
        window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
      } catch {}
    }

    return {
      recoverIfStuck,
      cleanup: () => {
        try {
          window.history.pushState = origPushState;
          window.history.replaceState = origReplaceState;
        } catch {}
      },
    };
  }

  const onboardingGuard = initOnboardingRouteGuard();

  let scanThrottleTimer = null;
  let idleCallbackId = null;
  let idleFallbackTimer = null;
  let lastDomPassAt = 0;
  let lastFullWalkAt = 0;
  const DOM_SCAN_THROTTLE_MS = 16;
  const FULL_WALK_INTERVAL_MS = 2500;

  function runDomPass(forceFullWalk = false) {
    if (document.hidden) return;
    const now = Date.now();
    lastDomPassAt = now;
    const shouldWalk = forceFullWalk || now - lastFullWalkAt >= FULL_WALK_INTERVAL_MS;
    if (shouldWalk) lastFullWalkAt = now;

    removeLegacyPanels();
    if (shouldWalk || document.documentElement.classList.contains("agy-custom-theme-active")) {
      syncThemeClass();
    }
    tagThemeSurfaces(forceFullWalk);
    suppressIntrusivePopups();
    onboardingGuard.recoverIfStuck();
    scanStickers();
    ensureSidebarProfileBar();
    maskSettingsDialogIdentity();

    const sidebarProfileBar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
    const hasSidebarBar = Boolean(sidebarProfileBar && sidebarProfileBar.isConnected);
    if (currentAnchor && currentAnchor.id === SIDEBAR_PROFILE_BAR_ID) {
      if (!document.contains(currentAnchor)) {
        currentAnchor = null;
        closeMenu();
      }
    } else if (!currentAnchor || !document.contains(currentAnchor)) {
      // Skip expensive full-body native account scan once the sidebar profile bar is mounted
      // (settings dialogs are masked separately by maskSettingsDialogIdentity).
      if (shouldWalk && !hasSidebarBar) {
        const anchor = findNativeAccountAnchor(latestStatus);
        if (anchor) {
          decorateAnchor(anchor);
        } else if (currentAnchor) {
          currentAnchor = null;
          closeMenu();
        }
      }
    } else {
      decorateAnchor(currentAnchor);
    }
    const legacySidebarBrowser = document.getElementById("agy-sidebar-browser-btn");
    if (legacySidebarBrowser) legacySidebarBrowser.remove();
    if (shouldWalk) {
      maskNativeGreetings();
    }
    ensureSettingsAccountsTab(shouldWalk);
    ensureOverviewDropdownBrowserButton();
    ensureChatGptModelPickerItems();
    syncComposerModelButtonOverride();
    maybeOpenWelcomeSetupModal();
    collabSync.reposition();
  }

  function scheduleDomScan() {
    if (document.hidden || scanScheduled) return;
    const elapsed = Date.now() - lastDomPassAt;
    if (elapsed < DOM_SCAN_THROTTLE_MS) {
      if (!scanThrottleTimer) {
        scanThrottleTimer = setTimeout(() => {
          scanThrottleTimer = null;
          scheduleDomScan();
        }, DOM_SCAN_THROTTLE_MS - elapsed);
      }
      return;
    }
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      idleCallbackId = null;
      idleFallbackTimer = null;
      runDomPass(false);
    };
    const run = () => {
      scanScheduled = false;
      idleCallbackId = null;
      idleFallbackTimer = null;
      runDomPass(false);
    };
    if (isModEnabled("instantSettings") && typeof window.requestAnimationFrame === "function") {
      idleFallbackTimer = window.requestAnimationFrame(run);
    } else if (typeof window.requestIdleCallback === "function") {
      idleCallbackId = window.requestIdleCallback(run, { timeout: 120 });
    } else {
      idleFallbackTimer = setTimeout(run, 16);
    }
  }

  const IGNORED_ANIM_CLASS_RE = /\b(snow|snowflake|flake|particle|confetti)\b/i;

  function isIgnoredMutationNode(node) {
    if (!(node instanceof Element)) return true;
    const tag = node.tagName;
    if (tag === "CANVAS" || tag === "STYLE" || tag === "SCRIPT" || tag === "SVG" || tag === "PATH") {
      return true;
    }
    const id = node.id || "";
    if (
      id === "agy-fx-bg-host" ||
      id === "agy-theme-style" ||
      id === MENU_ID ||
      id === SIDEBAR_PROFILE_BAR_ID ||
      id === ACCOUNTS_VIEW_ID ||
      id === APPEARANCE_PANEL_ID ||
      id === MODELS_BROWSER_PANEL_ID ||
      id === CHATGPT_USAGE_PANEL_ID ||
      id === SETUP_MODAL_ID ||
      id === ADD_ACCOUNT_MODAL_ID
    ) {
      return true;
    }
    const tid = node.getAttribute?.("data-testid");
    if (tid === "holiday-snow-overlay" || tid === "holiday-frost-overlay") {
      return true;
    }
    const cls = typeof node.className === "string" ? node.className : "";
    if (cls && (cls.includes("agy-collab-typing-pill") || IGNORED_ANIM_CLASS_RE.test(cls))) {
      return true;
    }
    if (
      node.hasAttribute?.("data-agy-overview-browser") ||
      node.hasAttribute?.("data-agy-chatgpt-models") ||
      node.hasAttribute?.("data-agy-chatgpt-model") ||
      node.closest?.(
        `#agy-fx-bg-host, [data-testid='holiday-snow-overlay'], [data-testid='holiday-frost-overlay'], #${APPEARANCE_PANEL_ID}, #${MODELS_BROWSER_PANEL_ID}, #${CHATGPT_USAGE_PANEL_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, .agy-collab-typing-pill, [data-agy-overview-browser='1'], [data-agy-chatgpt-models='1']`
      )
    ) {
      return true;
    }
    return false;
  }

  function onGlobalPointerDown(ev) {
    if (!menuOpen) return;
    const menu = document.getElementById(MENU_ID);
    if (menu && menu.contains(ev.target)) return;
    if (currentAnchor && currentAnchor.contains(ev.target)) return;
    closeMenu();
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === "Escape") {
      if (menuOpen) closeMenu();
      closeAddAccountModal();
      const backdrop = document.getElementById(SETUP_BACKDROP_ID);
      if (backdrop && !backdrop.hidden) {
        setupDismissed = true;
        closeSetupModal();
      }
    }
  }

  const observer = new MutationObserver((mutations) => {
    if (document.hidden || scanScheduled || scanThrottleTimer) return;
    for (const m of mutations) {
      if (isIgnoredMutationNode(m.target)) continue;
      if (m.type === "childList") {
        let hasRelevantChild = false;
        for (const n of m.addedNodes) {
          if (!isIgnoredMutationNode(n)) {
            hasRelevantChild = true;
            break;
          }
        }
        if (!hasRelevantChild) {
          for (const n of m.removedNodes) {
            if (!isIgnoredMutationNode(n)) {
              hasRelevantChild = true;
              break;
            }
          }
        }
        if (!hasRelevantChild) continue;
      }
      scheduleDomScan();
      break;
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  document.addEventListener("pointerdown", onGlobalPointerDown, true);
  document.addEventListener("keydown", onGlobalKeyDown, true);
  document.addEventListener("focusin", onComposerInteract, true);

  if (window.agyAccountBridge?.onStateChange) {
    unsubscribeBridge = window.agyAccountBridge.onStateChange((nextState) => {
      latestStatus = nextState;
      usageFetchedAt = 0;
      ensureOnboardingStorageAccepted(nextState?.activeEmail || null);
      if (menuOpen) renderMenu();
      if (accountsTabActive) renderAccountsViewContent();
      lastFullWalkAt = 0;
      scheduleDomScan();
    });
  }

  // Inject settings, profile bar, and theme immediately at startup without waiting for async RPCs.
  ensureOnboardingStorageAccepted(null);
  runDomPass(true);
  void Promise.all([refreshStatus(), refreshConfigAndIdentity(), refreshUsage(false)]).then(() => {
    ensureOnboardingStorageAccepted(latestStatus?.activeEmail || null);
    runDomPass(true);
  });

  window.__agyPatchCleanup = () => {
    if (scanThrottleTimer) {
      clearTimeout(scanThrottleTimer);
      scanThrottleTimer = null;
    }
    if (idleCallbackId !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleCallbackId);
      idleCallbackId = null;
    }
    if (idleFallbackTimer) {
      clearTimeout(idleFallbackTimer);
      idleFallbackTimer = null;
    }
    cachedSettingsNavInfo = null;
    onboardingGuard.cleanup();
    collabSync.cleanup();
    observer.disconnect();
    document.removeEventListener("pointerdown", onGlobalPointerDown, true);
    document.removeEventListener("keydown", onGlobalKeyDown, true);
    document.removeEventListener("focusin", onComposerInteract, true);
    if (unsubscribeBridge) {
      try {
        unsubscribeBridge();
      } catch {}
    }
    if (currentAnchor) cleanupAnchor(currentAnchor);
    hideAccountsView();
    removeInjectedAccountsTab();
    closeAppearanceModal();
    for (const id of [
      MENU_ID,
      SIDEBAR_PROFILE_BAR_ID,
      CHAT_NOTE_ID,
      SETTINGS_TAB_ID,
      ACCOUNTS_VIEW_ID,
      APPEARANCE_PANEL_ID,
      MODELS_BROWSER_PANEL_ID,
      SETUP_BACKDROP_ID,
      ADD_ACCOUNT_BACKDROP_ID,
      "agy-sidebar-browser-btn",
      "agy-welcome-sync-btn",
      "agy-settings-backgrounds-tab",
      "agy-settings-backgrounds-view",
    ]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
  };
})();
